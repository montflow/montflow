import { Effect, Exit } from "effect";
import { describe, expect, it } from "@effect/vitest";
import { WatcherQueryError } from "../types.ts";
import {
  QueueEvaluation,
  QueueWork,
  applyQueueSnapshot,
  assessGitHubMerge,
  classifyPr,
  createQueueState,
  evaluateQueue,
  planQueue,
  queryBackoffSeconds,
  readSnapshot,
  runQueued,
  runSimple,
  selectTierMajorStackDecision,
  type WatchClock,
} from "../policy.ts";
import {
  fakeReader,
  failedCheck,
  passingCheck,
  pendingCheck,
} from "../fakes.test-helper.ts";
import type {
  GitHubReader,
  NonEmpty,
  PollingOptions,
  PrContext,
  ProgressVerdict,
  PullRequestFacts,
  RollupState,
} from "../types.ts";
import { parsePrNumber } from "../types.ts";

const context = (number: number): PrContext => ({
  owner: "owner",
  repo: "repo",
  number: parsePrNumber(number),
});

const options = {
  interval: 10,
  sweepInterval: 300,
  timeout: 0,
  maxQueryErrors: 5,
  allowDraft: false,
} satisfies PollingOptions;

const openSnapshot = (pr: PrContext) =>
  readSnapshot({
    reader: fakeReader(),
    context: pr,
    pendingHistory: "omit",
    allowDraft: false,
  });

/** A clock whose `sleep` advances virtual time and records each sleep. */
const virtualClock = (onSleep: (seconds: number) => Effect.Effect<void>) => {
  const state = { now: 0 };

  const clock: WatchClock = {
    now: Effect.sync(() => state.now),
    observedAt: Effect.succeed("2026-07-26T00:00:00.000Z"),
    sleep: (seconds) =>
      Effect.gen(function* () {
        state.now += seconds;
        yield* onSleep(seconds);
      }),
  };

  return { clock, state };
};

describe("readiness truth table", () => {
  it.effect("covers every specified row and every UNKNOWN rollup value", () =>
    Effect.sync(() => {
      const cases: readonly [
        PullRequestFacts["mergeStateStatus"],
        RollupState,
        "allowed" | "refused",
      ][] = [
        ["BLOCKED", "FAILURE", "refused"],
        ["BLOCKED", "ERROR", "refused"],
        ["BLOCKED", "PENDING", "allowed"],
        ["UNSTABLE", "FAILURE", "allowed"],
        ["UNKNOWN", "ERROR", "allowed"],
        ["UNKNOWN", "EXPECTED", "allowed"],
        ["UNKNOWN", "FAILURE", "allowed"],
        ["UNKNOWN", "PENDING", "allowed"],
        ["UNKNOWN", "SUCCESS", "allowed"],
        ["UNKNOWN", null, "allowed"],
        ["CLEAN", "SUCCESS", "allowed"],
      ];

      for (const [mergeStateStatus, headRollupState, expected] of cases) {
        expect(
          assessGitHubMerge({ mergeStateStatus, headRollupState }).kind
        ).toBe(expected);
      }
    })
  );

  it.effect(
    "turns a clean visible list plus GitHub refusal into an explicit CI blocker",
    () =>
      Effect.gen(function* () {
        const reader = fakeReader({
          facts: { mergeStateStatus: "BLOCKED" },
          fastPath: { kind: "checks", checks: [passingCheck()] },
          commitRollups: [{ oid: "head", state: "FAILURE" }],
        });

        const snapshot = yield* readSnapshot({
          reader,
          context: context(1),
          pendingHistory: "include",
          allowDraft: false,
        });

        expect(snapshot.kind).toBe("open");

        if (snapshot.kind !== "open") throw new Error("expected open snapshot");
        expect(snapshot.ci.kind).toBe("ci-github-rejected");
        expect(classifyPr(snapshot)).toMatchObject({
          kind: "blocker",
          blocker: { kind: "failing-checks" },
        });
      })
  );
});

describe("snapshot query planning", () => {
  it.effect("does not query commit rollups while queued checks are pending", () =>
    Effect.gen(function* () {
      const reader = fakeReader({
        fastPath: { kind: "checks", checks: [pendingCheck()] },
      });

      const snapshot = yield* readSnapshot({
        reader,
        context: context(2),
        pendingHistory: "omit",
        allowDraft: false,
      });

      expect(snapshot.kind).toBe("open");

      if (snapshot.kind !== "open") throw new Error("expected open snapshot");
      expect(snapshot.ci.kind).toBe("ci-pending");
      expect(reader.calls).toEqual([
        "pullRequest",
        "reviewThreadPage:null",
        "checksFastPath",
      ]);
    })
  );

  it.effect("queries rollups for settled and failed lists", () =>
    Effect.gen(function* () {
      const settled = fakeReader();
      yield* readSnapshot({
        reader: settled,
        context: context(3),
        pendingHistory: "omit",
        allowDraft: false,
      });
      expect(settled.calls).toContain("commitRollups");

      const failed = fakeReader({
        fastPath: { kind: "checks", checks: [failedCheck()] },
      });

      yield* readSnapshot({
        reader: failed,
        context: context(4),
        pendingHistory: "omit",
        allowDraft: false,
      });
      expect(failed.calls).toContain("commitRollups");
    })
  );

  it.effect("short-circuits merged rows before threads and checks", () =>
    Effect.gen(function* () {
      const reader = fakeReader({
        facts: { state: "MERGED", mergedAt: "2026-07-26T00:00:00Z" },
      });

      const snapshot = yield* readSnapshot({
        reader,
        context: context(5),
        pendingHistory: "include",
        allowDraft: false,
      });

      expect(snapshot.kind).toBe("merged");
      expect(reader.calls).toEqual(["pullRequest"]);
    })
  );
});

it.effect("scans stacks tier-major so an upstack conflict outranks frontier CI", () =>
  Effect.gen(function* () {
    const frontier = yield* readSnapshot({
      reader: fakeReader({
        fastPath: { kind: "checks", checks: [failedCheck()] },
        commitRollups: [{ oid: "head", state: "FAILURE" }],
      }),
      context: context(10),
      pendingHistory: "omit",
      allowDraft: false,
    });

    const upstack = yield* readSnapshot({
      reader: fakeReader({ facts: { mergeable: "CONFLICTING" } }),
      context: context(11),
      pendingHistory: "omit",
      allowDraft: false,
    });

    const decision = selectTierMajorStackDecision([frontier, upstack]);
    expect(decision).toMatchObject({
      kind: "blocker",
      blocker: { kind: "merge-conflicts", pr: { number: 11 } },
    });
  })
);

it.effect("attributes a stack wait to the PR whose checks are pending, not the bottom", () =>
  Effect.gen(function* () {
    const readyBottom = yield* readSnapshot({
      reader: fakeReader(),
      context: context(20),
      pendingHistory: "omit",
      allowDraft: false,
    });

    const pendingUpstack = yield* readSnapshot({
      reader: fakeReader({
        fastPath: { kind: "checks", checks: [pendingCheck("upstack-build")] },
      }),
      context: context(21),
      pendingHistory: "omit",
      allowDraft: false,
    });

    const decision = selectTierMajorStackDecision([readyBottom, pendingUpstack]);
    expect(decision).toMatchObject({
      kind: "waiting",
      frontier: { number: 21 },
      pending: [{ name: "upstack-build" }],
    });
  })
);

it.effect("waits on a draft while checks are pending, then reports the draft gate", () =>
  Effect.gen(function* () {
    const pending = yield* readSnapshot({
      reader: fakeReader({
        facts: { isDraft: true },
        fastPath: { kind: "checks", checks: [pendingCheck()] },
      }),
      context: context(12),
      pendingHistory: "omit",
      allowDraft: false,
    });

    expect(classifyPr(pending).kind).toBe("waiting");

    const settled = yield* readSnapshot({
      reader: fakeReader({ facts: { isDraft: true } }),
      context: context(12),
      pendingHistory: "omit",
      allowDraft: false,
    });

    expect(classifyPr(settled)).toMatchObject({
      kind: "blocker",
      blocker: { kind: "merge-gate", reason: "draft-pr" },
    });
  })
);

describe("queued-stack cadence", () => {
  it.effect("drops a sweep head only after its snapshot succeeds", () =>
    Effect.gen(function* () {
      const queue = [
        context(20),
        context(21),
        context(22),
      ] satisfies NonEmpty<PrContext>;

      let state = createQueueState(queue, 0);
      const first = yield* openSnapshot(queue[0]);
      state = applyQueueSnapshot(state, first, 0, options).state;
      expect(QueueWork.$is("WholeStackSweep")(state.work)).toBe(true);
      expect(state.work).toMatchObject({ remaining: [{ number: 21 }, { number: 22 }] });
      const second = yield* openSnapshot(queue[1]);
      state = applyQueueSnapshot(state, second, 60, options).state;
      expect(QueueWork.$is("WholeStackSweep")(state.work)).toBe(true);
      expect(state.work).toMatchObject({ remaining: [{ number: 22 }] });
    })
  );

  it.effect("resumes the sweep at the PR whose read failed", () =>
    Effect.gen(function* () {
      const middle = context(21);
      const base = fakeReader();
      let failNext = true;
      const timeline: string[] = [];

      const reader = {
        ...base,
        pullRequest: (pr: PrContext) =>
          Effect.suspend(() => {
            if (pr.number === middle.number && failNext) {
              failNext = false;
              timeline.push(`fail:${pr.number}`);

              return Effect.fail(
                new WatcherQueryError({
                  failure: {
                    kind: "command-exit",
                    retryable: true,
                    detail: "rate limited",
                    code: 1,
                  },
                })
              );
            }

            timeline.push(`read:${pr.number}`);

            return base.pullRequest(pr);
          }),
      } satisfies GitHubReader;

      let sleeps = 0;

      const { clock } = virtualClock(() =>
        Effect.gen(function* () {
          timeline.push("sleep");
          sleeps += 1;

          if (sleeps === 2)
            return yield* Effect.die(new Error("stop after resume proof"));
        })
      );

      const exit = yield* Effect.exit(
        runQueued({
          dependencies: {
            reader,
            clock,
            emit: (verdict) =>
              Effect.sync(() => {
                timeline.push(`emit:${verdict.kind}`);
              }),
          },
          contexts: [context(20), middle, context(22)],
          options,
        })
      );

      expect(Exit.isFailure(exit)).toBe(true);
      expect(String(exit)).toContain("stop after resume proof");
      expect(timeline).toEqual([
        "emit:QUEUE",
        "read:20",
        "fail:21",
        "emit:RETRY",
        "sleep",
        "read:21",
        "read:22",
        "emit:STATUS",
        "emit:WAITING",
        "sleep",
      ]);
    })
  );

  it.effect("emits a completed sweep only after its final successful snapshot", () =>
    Effect.gen(function* () {
      const queue = [context(30), context(31)] satisfies NonEmpty<PrContext>;
      let state = createQueueState(queue, 0);

      const first = applyQueueSnapshot(
        state,
        yield* openSnapshot(queue[0]),
        0,
        options
      );

      expect(first.completedSweepRows).toBeNull();
      state = first.state;

      const second = applyQueueSnapshot(
        state,
        yield* openSnapshot(queue[1]),
        5,
        options
      );

      expect(
        second.completedSweepRows?.map((row) => Number(row.context.number))
      ).toEqual([30, 31]);
      expect(second.state.nextSweepAt).toBe(305);
    })
  );

  it.effect("ADVANCE continues directly to the new frontier without sleeping", () =>
    Effect.gen(function* () {
      const one = context(40);
      const two = context(41);
      const base = fakeReader();
      const reads = new Map<number, number>();
      const timeline: string[] = [];

      const reader = {
        ...base,
        pullRequest: (pr: PrContext) =>
          Effect.gen(function* () {
            timeline.push(`read:${pr.number}`);
            const facts = yield* base.pullRequest(pr);
            const count = (reads.get(pr.number) ?? 0) + 1;
            reads.set(pr.number, count);

            return pr.number === one.number && count > 1
              ? {
                  ...facts,
                  state: "MERGED" as const,
                  mergedAt: "2026-07-26T00:00:00Z",
                }
              : facts;
          }),
      } satisfies GitHubReader;

      const emitted: ProgressVerdict[] = [];
      let sleeps = 0;

      const { clock } = virtualClock(() =>
        Effect.gen(function* () {
          timeline.push("sleep");
          sleeps += 1;

          if (sleeps === 2)
            return yield* Effect.die(new Error("stop after advance proof"));
        })
      );

      const exit = yield* Effect.exit(
        runQueued({
          dependencies: {
            reader,
            clock,
            emit: (verdict) =>
              Effect.sync(() => {
                emitted.push(verdict);
                timeline.push(`emit:${verdict.kind}`);
              }),
          },
          contexts: [one, two],
          options,
        })
      );

      expect(Exit.isFailure(exit)).toBe(true);
      expect(String(exit)).toContain("stop after advance proof");
      expect(emitted.some((event) => event.kind === "ADVANCE")).toBe(true);
      const firstSleep = timeline.indexOf("sleep");
      expect(timeline.slice(firstSleep, firstSleep + 5)).toEqual([
        "sleep",
        "read:40",
        "emit:ADVANCE",
        "read:41",
        "emit:WAITING",
      ]);
    })
  );

  it.effect("deduplicates identical waits and schedules the next due sweep", () =>
    Effect.gen(function* () {
      const queue = [context(50)] satisfies NonEmpty<PrContext>;
      let state = createQueueState(queue, 0);
      state = applyQueueSnapshot(
        state,
        yield* openSnapshot(queue[0]),
        0,
        options
      ).state;
      const first = evaluateQueue(state, 0, options);
      expect(QueueEvaluation.$is("Waiting")(first)).toBe(true);

      if (!QueueEvaluation.$is("Waiting")(first)) throw new Error("expected waiting");
      expect(first.emit).toBe(true);
      const second = evaluateQueue(first.state, 10, options);
      expect(QueueEvaluation.$is("Waiting")(second)).toBe(true);

      if (!QueueEvaluation.$is("Waiting")(second)) throw new Error("expected waiting");
      expect(second.emit).toBe(false);
      expect(QueueWork.$is("WholeStackSweep")(planQueue(second.state, 300).work)).toBe(true);
    })
  );
});

it("uses the specified retry floor and cap", () => {
  expect(queryBackoffSeconds(1, 1)).toBe(60);
  expect(queryBackoffSeconds(1, 2)).toBe(120);
  expect(queryBackoffSeconds(60, 4)).toBe(300);
});

describe("polling deadline sleeps", () => {
  for (const mode of ["single", "queued-stack", "query-retry"] as const) {
    it.effect(`caps ${mode} sleeps at the configured deadline`, () =>
      Effect.gen(function* () {
        const sleeps: number[] = [];

        const pending = fakeReader({
          fastPath: { kind: "checks", checks: [pendingCheck()] },
        });

        const reader =
          mode === "query-retry"
            ? {
                ...pending,
                pullRequest: () =>
                  Effect.fail(
                    new WatcherQueryError({
                      failure: {
                        kind: "command-exit",
                        retryable: true,
                        code: 1,
                        detail: "temporary failure",
                      },
                    })
                  ),
              }
            : pending;

        const { clock, state } = virtualClock((seconds) =>
          Effect.sync(() => {
            sleeps.push(seconds);
          })
        );

        const polling = { ...options, interval: 60, timeout: 5 };
        const dependencies = { reader, clock, emit: () => Effect.void };

        const result =
          mode === "queued-stack"
            ? yield* runQueued({
                dependencies,
                contexts: [context(1)],
                options: polling,
              })
            : yield* runSimple({
                dependencies,
                contexts: [context(1)],
                mode: "single",
                statusOnly: false,
                options: polling,
              });

        expect(result.kind).toBe("TIMEOUT");
        expect(sleeps).toEqual([5]);
        expect(state.now).toBe(5);
      })
    );
  }

  it.effect("preserves the polling interval when the deadline is disabled", () =>
    Effect.gen(function* () {
      let reads = 0;
      const sleeps: number[] = [];

      const pending = fakeReader({
        fastPath: { kind: "checks", checks: [pendingCheck()] },
      });

      const passed = fakeReader({
        fastPath: { kind: "checks", checks: [passingCheck()] },
      });

      const { clock } = virtualClock((seconds) =>
        Effect.sync(() => {
          sleeps.push(seconds);
        })
      );

      const result = yield* runSimple({
        dependencies: {
          reader: {
            ...pending,
            checksFastPath: (pr) => {
              reads += 1;

              return reads === 1
                ? pending.checksFastPath(pr)
                : passed.checksFastPath(pr);
            },
          },
          clock,
          emit: () => Effect.void,
        },
        contexts: [context(1)],
        mode: "single",
        statusOnly: false,
        options: { ...options, interval: 60, timeout: 0 },
      });

      expect(result.kind).toBe("READY");
      expect(sleeps).toEqual([60]);
    })
  );
});
