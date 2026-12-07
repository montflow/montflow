import { Config, Effect, FileSystem, Path, Schema } from "effect";
import { NodeServices } from "@effect/platform-node";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import { describe, expect, it } from "@effect/vitest";
import {
  buildReviewThreads,
  mapRollupNode,
  orderStack,
  parseFastCheck,
  parsePullRequest,
  parseReviewThreadPage,
  resolveChecks,
  resolveContext,
  resolveReviewThreads,
} from "../github.ts";
import {
  fakeReader,
  failedCheck,
  passingCheck,
  pendingCheck,
} from "../fakes.test-helper.ts";
import { WatcherQueryError, parsePrNumber } from "../types.ts";

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const failureOf = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(Effect.flip);

const context = {
  owner: "owner",
  repo: "repo",
  number: parsePrNumber(42),
};

/** Absolute path of a module under the watch-pr directory. */
const modulePath = (path: Path.Path, name: string) =>
  path.resolve(import.meta.dirname, "..", name);

/** Runs a bun program in a child process and returns its stdout. */
const envOptions = (env?: Record<string, string>) =>
  env === undefined ? undefined : { env, extendEnv: true };

const runBunProgram = Effect.fn("github.test.runBunProgram")(function* (
  program: string,
  env?: Record<string, string>
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

  return yield* spawner
    .string(
      ChildProcess.make("bun", ["-e", program], envOptions(env))
    )
    .pipe(Effect.timeout("2 seconds"));
});

describe("checks fallback chain", () => {
  it.effect("uses a non-empty fast-path result without a rollup query", () =>
    Effect.gen(function* () {
      const reader = fakeReader({
        fastPath: { kind: "checks", checks: [passingCheck("fast")] },
      });

      const read = yield* resolveChecks(reader, context);
      expect(read.source).toBe("gh-pr-checks");
      expect(read.checks.map((check) => check.name)).toEqual(["fast"]);
      expect(reader.calls).toEqual(["checksFastPath"]);
    })
  );

  it.effect("paginates GraphQL when the fast path is unusable", () =>
    Effect.gen(function* () {
      const reader = fakeReader({
        fastPath: { kind: "unusable", exitCode: 8, stderr: "" },
        rollupPages: [
          { checks: [passingCheck("first")], endCursor: "next" },
          { checks: [failedCheck("second")], endCursor: null },
        ],
      });

      const read = yield* resolveChecks(reader, context);
      expect(read.source).toBe("graphql-rollup");
      expect(read.checks.map((check) => check.name)).toEqual(["first", "second"]);
      expect(reader.calls).toEqual([
        "checksFastPath",
        "checkRollupPage:null",
        "checkRollupPage:next",
      ]);
    })
  );

  it.effect("falls back when valid fast-path JSON represented an empty list", () =>
    Effect.gen(function* () {
      const reader = fakeReader({
        fastPath: { kind: "checks", checks: [] },
        rollupPages: [{ checks: [pendingCheck("fallback")], endCursor: null }],
      });

      expect((yield* resolveChecks(reader, context)).checks[0].name).toBe(
        "fallback"
      );
      expect(reader.calls).toEqual(["checksFastPath", "checkRollupPage:null"]);
    })
  );

  it.effect("fails closed when both paths are empty", () =>
    Effect.gen(function* () {
      const reader = fakeReader({
        fastPath: {
          kind: "unusable",
          exitCode: 8,
          stderr: "credential cannot read checks",
        },
      });

      const error = yield* failureOf(resolveChecks(reader, context));

      expect(error).toBeInstanceOf(WatcherQueryError);

      expect(error).toMatchObject({ failure: { kind: "checks-unavailable" } });
      expect(reader.calls).toEqual(["checksFastPath", "checkRollupPage:null"]);
    })
  );
});

describe("rollup node mapping", () => {
  it.effect("maps terminal and non-terminal CheckRun states fail closed", () =>
    Effect.gen(function* () {
      const cases = [
        ["IN_PROGRESS", null, "pending", "PENDING"],
        ["COMPLETED", "SUCCESS", "passed", "SUCCESS"],
        ["COMPLETED", "NEUTRAL", "skipped", "NEUTRAL"],
        ["COMPLETED", "SKIPPED", "skipped", "SKIPPED"],
        ["COMPLETED", "ACTION_REQUIRED", "failed", "ACTION_REQUIRED"],
        ["COMPLETED", "TIMED_OUT", "failed", "FAILURE"],
        ["COMPLETED", "FUTURE_VALUE", "failed", "FAILURE"],
      ] as const;

      for (const [status, conclusion, kind, reportedState] of cases) {
        expect(
          yield* mapRollupNode({
            __typename: "CheckRun",
            name: "ci",
            status,
            conclusion,
          })
        ).toMatchObject({ kind, reportedState });
      }
    })
  );

  it.effect("classifies an in-progress Code Review Gate from the rollup as the gate", () =>
    Effect.gen(function* () {
      expect(
        yield* mapRollupNode({
          __typename: "CheckRun",
          name: "Code Review Gate",
          status: "IN_PROGRESS",
          conclusion: null,
        })
      ).toMatchObject({ kind: "code-review-gate" });
      expect(
        yield* mapRollupNode({
          __typename: "StatusContext",
          context: "Code Review Gate",
          state: "PENDING",
        })
      ).toMatchObject({ kind: "code-review-gate" });
    })
  );

  it.effect("classifies a Code Review Gate waiting on an owner approval as the gate", () =>
    Effect.gen(function* () {
      expect(
        yield* mapRollupNode({
          __typename: "CheckRun",
          name: "Code Review Gate",
          status: "COMPLETED",
          conclusion: "ACTION_REQUIRED",
          description: "1 of 2 policies",
        })
      ).toMatchObject({
        kind: "code-review-gate",
        reportedState: "ACTION_REQUIRED",
      });
    })
  );

  it.effect("classifies a fast-path Code Review Gate waiting on an owner approval as the gate", () =>
    Effect.gen(function* () {
      expect(
        yield* parseFastCheck({
          name: "Code Review Gate",
          state: "ACTION_REQUIRED",
          bucket: "fail",
        })
      ).toMatchObject({
        kind: "code-review-gate",
        reportedState: "ACTION_REQUIRED",
      });
      expect(
        yield* parseFastCheck({
          name: "ci",
          state: "ACTION_REQUIRED",
          bucket: "fail",
        })
      ).toMatchObject({ kind: "failed", reportedState: "ACTION_REQUIRED" });
    })
  );

  it.effect("maps StatusContext states and drops unknown typenames", () =>
    Effect.gen(function* () {
      expect(
        yield* mapRollupNode({
          __typename: "StatusContext",
          context: "ci",
          state: "EXPECTED",
        })
      ).toMatchObject({ kind: "pending", reportedState: "PENDING" });
      expect(
        yield* mapRollupNode({
          __typename: "StatusContext",
          context: "ci",
          state: "FUTURE_VALUE",
        })
      ).toMatchObject({ kind: "failed", reportedState: "FUTURE_VALUE" });
      expect(yield* mapRollupNode({ __typename: "FutureNode" })).toBeNull();
    })
  );
});

describe("closed enum parsing", () => {
  const rawPullRequest = {
    mergeable: "MERGEABLE",
    mergeStateStatus: "CLEAN",
    reviewDecision: "APPROVED",
    headRefOid: "head",
    headRefName: "feature",
    baseRefName: "main",
    state: "OPEN",
    mergedAt: null,
    isDraft: false,
  };

  it.effect("accepts mergeStateStatus CONFLICTING", () =>
    Effect.gen(function* () {
      expect(
        (yield* parsePullRequest(
          { ...rawPullRequest, mergeStateStatus: "CONFLICTING" },
          context
        )).mergeStateStatus
      ).toBe("CONFLICTING");
    })
  );

  it.effect("reads gh's empty reviewDecision as no decision rather than a parse failure", () =>
    Effect.gen(function* () {
      expect(
        (yield* parsePullRequest(
          { ...rawPullRequest, reviewDecision: "" },
          context
        )).reviewDecision
      ).toBeNull();
    })
  );

  it.effect("still rejects an unknown reviewDecision", () =>
    Effect.gen(function* () {
      const error = yield* failureOf(
        parsePullRequest({ ...rawPullRequest, reviewDecision: "MAYBE" }, context)
      );

      expect(error).toBeInstanceOf(WatcherQueryError);
    })
  );

  it.effect("rejects unknown enum values as retryable errors carrying the raw value", () =>
    Effect.gen(function* () {
      const error = yield* failureOf(
        parsePullRequest(
          { ...rawPullRequest, mergeStateStatus: "FUTURE_STATE" },
          context
        )
      );


      expect(error).toBeInstanceOf(WatcherQueryError);

      expect(error).toMatchObject({
        failure: {
          kind: "missing-key",
          retryable: true,
          rawValue: '"FUTURE_STATE"',
        },
      });
    })
  );
});

it.effect("annotates Bugbot threads with distinct review-pass counts", () =>
  Effect.gen(function* () {
    const response = {
      data: {
        repository: {
          pullRequest: {
            reviewThreads: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [
                {
                  id: "one",
                  isResolved: false,
                  comments: {
                    nodes: [
                      {
                        body: "RUN_ID: run-1",
                        createdAt: "now",
                        path: "a.ts",
                        line: 1,
                        author: { login: "bugbot" },
                      },
                    ],
                  },
                },
                {
                  id: "two",
                  isResolved: false,
                  comments: {
                    nodes: [
                      {
                        body: "CURSOR_AUTOMATION_ID: run-2 severity high",
                        createdAt: "now",
                        path: null,
                        line: null,
                        author: { login: "cursor" },
                      },
                    ],
                  },
                },
                {
                  id: "resolved",
                  isResolved: true,
                  comments: {
                    nodes: [
                      {
                        body: "RUN_ID: run-3",
                        createdAt: "now",
                        path: null,
                        line: null,
                        author: { login: "bugbot" },
                      },
                    ],
                  },
                },
              ],
            },
          },
        },
      },
    };

    const threads = buildReviewThreads(
      (yield* parseReviewThreadPage(response)).threads
    );

    expect(threads).toHaveLength(2);
    expect(threads.map((thread) => thread.isBugbot)).toEqual([true, true]);
    expect(threads.map((thread) => thread.bugbotReviewPasses)).toEqual([3, 3]);
  })
);

const thread = (id: string, resolved = false) => ({
    id,
    firstComment: {
      authorLogin: "someone",
      body: "please fix",
      path: "a.ts",
      line: 1,
      createdAt: "now",
    },
    resolved,
  });

const bugbot = (id: string, runId: string) => ({
    id,
    firstComment: {
      authorLogin: "bugbot",
      body: `RUN_ID: ${runId}`,
      path: "a.ts",
      line: 1,
      createdAt: "now",
    },
    resolved: false,
  });

describe("review thread pagination", () => {

  it.effect("keeps walking pages until the cursor is exhausted", () =>
    Effect.gen(function* () {
      const reader = fakeReader({
        threadPages: [
          { threads: [thread("one")], endCursor: "next" },
          { threads: [thread("two")], endCursor: "last" },
          { threads: [thread("three")], endCursor: null },
        ],
      });

      const threads = yield* resolveReviewThreads(reader, context);
      expect(threads.map((item) => item.id)).toEqual(["one", "two", "three"]);
      expect(reader.calls).toEqual([
        "reviewThreadPage:null",
        "reviewThreadPage:next",
        "reviewThreadPage:last",
      ]);
    })
  );

  it.effect("sees an unresolved thread that sits past the first page", () =>
    Effect.gen(function* () {
      const reader = fakeReader({
        threadPages: [
          { threads: [thread("early", true)], endCursor: "next" },
          { threads: [thread("late")], endCursor: null },
        ],
      });

      const threads = yield* resolveReviewThreads(reader, context);
      expect(threads.map((item) => item.id)).toEqual(["late"]);
    })
  );

  it.effect("stops after a single page when the cursor is exhausted", () =>
    Effect.gen(function* () {
      const reader = fakeReader({
        threadPages: [{ threads: [thread("only")], endCursor: null }],
      });

      expect((yield* resolveReviewThreads(reader, context)).length).toBe(1);
      expect(reader.calls).toEqual(["reviewThreadPage:null"]);
    })
  );

  it.effect("counts Bugbot review passes across every page", () =>
    Effect.gen(function* () {
      const reader = fakeReader({
        threadPages: [
          { threads: [bugbot("one", "run-1")], endCursor: "next" },
          { threads: [bugbot("two", "run-2")], endCursor: null },
        ],
      });

      const threads = yield* resolveReviewThreads(reader, context);
      expect(threads.map((item) => item.bugbotReviewPasses)).toEqual([2, 2]);
    })
  );

  it.effect("drops resolved threads from later pages too", () =>
    Effect.gen(function* () {
      const reader = fakeReader({
        threadPages: [
          { threads: [thread("one")], endCursor: "next" },
          { threads: [thread("two", true)], endCursor: null },
        ],
      });

      expect(
        (yield* resolveReviewThreads(reader, context)).map((item) => item.id)
      ).toEqual(["one"]);
    })
  );

  it.effect("rejects a page that omits pageInfo instead of assuming one page", () =>
    Effect.gen(function* () {
      const response = {
        data: {
          repository: {
            pullRequest: { reviewThreads: { nodes: [] } },
          },
        },
      };

      const error = yield* failureOf(parseReviewThreadPage(response));

      expect(error).toBeInstanceOf(WatcherQueryError);
    })
  );
});

describe("context and stack discovery", () => {
  it.effect("returns a fully explicit context without any reader call", () =>
    Effect.gen(function* () {
      const reader = fakeReader();
      expect(
        yield* resolveContext({
          reader,
          owner: "explicit",
          repo: "repo",
          pr: context.number,
        })
      ).toEqual({ owner: "explicit", repo: "repo", number: context.number });
      expect(reader.calls).toEqual([]);
    })
  );

  it.effect("uses the local origin before currentPr for an explicit number", () =>
    Effect.gen(function* () {
      const reader = fakeReader({ origin: { owner: "local", repo: "checkout" } });
      expect(
        yield* resolveContext({
          reader,
          owner: null,
          repo: null,
          pr: context.number,
        })
      ).toEqual({ owner: "local", repo: "checkout", number: context.number });
      expect(reader.calls).toEqual(["originRepo"]);
    })
  );

  it("orders the connected stack bottom-to-top", () => {
    const ordered = orderStack(context, [
      {
        number: parsePrNumber(41),
        headRefName: "base-feature",
        isCrossRepository: false,
        baseRefName: "main",
      },
      {
        number: context.number,
        headRefName: "feature",
        isCrossRepository: false,
        baseRefName: "base-feature",
      },
      {
        number: parsePrNumber(43),
        headRefName: "upstack",
        isCrossRepository: false,
        baseRefName: "feature",
      },
    ]);

    expect(ordered.map((item) => Number(item.number))).toEqual([41, 42, 43]);
  });

  it("does not use a fork's same-named head as a stack parent", () => {
    const ordered = orderStack(context, [
      { number: parsePrNumber(41), headRefName: "base-feature", baseRefName: "main", isCrossRepository: true },
      { number: context.number, headRefName: "feature", baseRefName: "base-feature", isCrossRepository: false },
    ]);

    expect(ordered.map((item) => Number(item.number))).toEqual([42]);
  });

  it("does not attach upstream branch children to a fork head", () => {
    const ordered = orderStack(context, [
      { number: context.number, headRefName: "feature", baseRefName: "main", isCrossRepository: true },
      { number: parsePrNumber(43), headRefName: "upstack", baseRefName: "feature", isCrossRepository: false },
    ]);

    expect(ordered.map((item) => Number(item.number))).toEqual([42]);
  });

  it.effect("terminates when an unrelated fork opens main against main", () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;

      // Bound the subprocess so this regression reports a failure instead of hanging the suite.
      const program = `import { orderStack } from ${encodeJson(modulePath(path, "github.ts"))};
console.log(JSON.stringify(orderStack(${encodeJson(context)}, [
  { number: 41, headRefName: "main", baseRefName: "main", isCrossRepository: true },
  { number: 42, headRefName: "feature", baseRefName: "main", isCrossRepository: false }
]).map((pr) => pr.number)));`;

      const stdout = yield* runBunProgram(program);
      expect(decodeJson(stdout.trim())).toEqual([42]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  );

  it.effect("requests and parses fork identity from gh before stack discovery", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;

      const directory = yield* fs.makeTempDirectoryScoped({
        prefix: "watch-pr-fork-",
      });

      const gh = path.join(directory, "gh");

      yield* fs.writeFileString(
        gh,
        `#!/bin/sh
case "$*" in
  *number,headRefName,baseRefName,isCrossRepository*) ;;
  *) exit 2 ;;
esac
printf '%s\\n' '[{"number":42,"headRefName":"feature","baseRefName":"main","isCrossRepository":true}]'
`
      );
      yield* fs.chmod(gh, 0o755);

      const pathEnv = yield* Config.String("PATH");

      const program = `import { GitHubReaderLive, GitHubReaderService } from ${encodeJson(modulePath(path, "github.ts"))};
import { NodeServices } from "@effect/platform-node";
import { Effect } from "effect";
const prs = await Effect.runPromise(Effect.gen(function* () {
  const reader = yield* GitHubReaderService;
  return yield* reader.openPullRequests({ owner: "owner", repo: "repo" });
}).pipe(Effect.provide(GitHubReaderLive), Effect.provide(NodeServices.layer)));
console.log(JSON.stringify(prs));`;

      const stdout = yield* runBunProgram(program, {
        PATH: `${directory}:${pathEnv}`,
      });

      expect(decodeJson(stdout.trim())).toEqual([
        {
          number: 42,
          headRefName: "feature",
          baseRefName: "main",
          isCrossRepository: true,
        },
      ]);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer))
  );
});
