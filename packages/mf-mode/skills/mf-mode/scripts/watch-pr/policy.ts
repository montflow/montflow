import { Data, Effect } from "effect";
import type { PlatformError } from "effect/PlatformError";
import {
  resolveChecks,
  resolveReviewThreads,
} from "./github.ts";
import type * as T from "./types.ts";
import { WatcherQueryError, nonEmpty } from "./types.ts";

export function assessGitHubMerge(args: {
  readonly mergeStateStatus: T.MergeStateStatus;
  readonly headRollupState: T.RollupState;
}): T.GitHubMergeAssessment {
  if (args.mergeStateStatus === "BLOCKED") {
    if (args.headRollupState === "ERROR" || args.headRollupState === "FAILURE")
      return {
        kind: "refused",
        mergeStateStatus: args.mergeStateStatus,
        headRollupState: args.headRollupState,
      };

    return {
      kind: "allowed",
      basis: "rollup",
      mergeStateStatus: args.mergeStateStatus,
      headRollupState: args.headRollupState,
    };
  }

  return {
    kind: "allowed",
    basis: "merge-state",
    mergeStateStatus: args.mergeStateStatus,
    headRollupState: args.headRollupState,
  };
}

const mergeAssessment = Effect.fnUntraced(function* (
  reader: T.GitHubReader,
  facts: T.PullRequestFacts
) {
  const commits = yield* reader.commitRollups(facts.context);

  const headRollupState =
    facts.headRefOid === null
      ? null
      : (commits.find((commit) => commit.oid === facts.headRefOid)?.state ??
        null);

  return {
    hadPreviousPassingCi: commits.some(
      (commit) => commit.oid !== facts.headRefOid && commit.state === "SUCCESS"
    ),
    github: assessGitHubMerge({
      mergeStateStatus: facts.mergeStateStatus,
      headRollupState,
    }),
  };
});

const AUTOMATION_TOKENS = [
  "bugbot",
  "security review",
  "pr review automation",
  "review automation",
] as const;

export const readSnapshot = Effect.fnUntraced(function* (args: {
  readonly reader: T.GitHubReader;
  readonly context: T.PrContext;
  readonly pendingHistory: "include" | "omit";
  readonly allowDraft: boolean;
}) {
  const facts = yield* args.reader.pullRequest(args.context);

  if (facts.state === "MERGED" || facts.mergedAt !== null)
    return { kind: "merged", context: args.context, facts } satisfies T.PrSnapshot;

  if (facts.state === "CLOSED")
    return { kind: "closed", context: args.context, facts } satisfies T.PrSnapshot;
  const threads = yield* resolveReviewThreads(args.reader, args.context);
  const checks = yield* resolveChecks(args.reader, args.context);

  const failed = nonEmpty(
    checks.checks.filter(
      (check): check is T.FailedCheck => check.kind === "failed"
    )
  );

  const pending = nonEmpty(
    checks.checks.filter(
      (check): check is T.PendingCheck => check.kind === "pending"
    )
  );

  let ci: T.CiState;

  if (failed === null && pending !== null && args.pendingHistory === "omit")
    ci = {
      kind: "ci-pending",
      source: checks.source,
      all: checks.checks,
      failed: [],
      pending,
      hadPreviousPassingCi: false,
    };
  else {
    const merge = yield* mergeAssessment(args.reader, facts);

    const base = {
      source: checks.source,
      all: checks.checks,
      hadPreviousPassingCi: merge.hadPreviousPassingCi,
    };

    if (failed !== null)
      ci = {
        ...base,
        kind: "ci-failing",
        failed,
        pending: pending ?? [],
        github: merge.github,
      };
    else if (merge.github.kind === "refused")
      ci = {
        ...base,
        kind: "ci-github-rejected",
        failed: [],
        pending: pending ?? [],
        github: merge.github,
      };
    else if (pending !== null)
      ci = { ...base, kind: "ci-pending", failed: [], pending };
    else
      ci = {
        ...base,
        kind: "ci-clean",
        failed: [],
        pending: [],
        github: merge.github,
      };
  }

  return {
    kind: "open",
    context: args.context,
    facts,
    threads,
    ci,
    reviewAutomationRunning: checks.checks.some(
      (check) =>
        check.kind === "pending" &&
        AUTOMATION_TOKENS.some((token) =>
          check.name.toLowerCase().includes(token)
        )
    ),
  } satisfies T.PrSnapshot;
});

const conflictBlocker = (row: T.PrSnapshot): T.MergeBlocker | null =>
  row.kind === "open" &&
  (row.facts.mergeable === "CONFLICTING" ||
    row.facts.mergeStateStatus === "DIRTY" ||
    row.facts.mergeStateStatus === "CONFLICTING")
    ? { kind: "merge-conflicts", pr: row.context, facts: row.facts }
    : null;

function threadBlocker(row: T.PrSnapshot): T.MergeBlocker | null {
  if (row.kind !== "open") return null;
  const threads = nonEmpty(row.threads);

  return threads === null
    ? null
    : { kind: "review-threads", pr: row.context, threads };
}

const ciBlocker = (row: T.PrSnapshot): T.MergeBlocker | null =>
  row.kind === "open" &&
  (row.ci.kind === "ci-failing" || row.ci.kind === "ci-github-rejected")
    ? { kind: "failing-checks", pr: row.context, ci: row.ci }
    : null;

function gateReason(
  row: T.PrSnapshot,
  allowDraft: boolean
): T.MergeGateReason | null {
  if (row.kind === "merged") return null;

  if (row.kind === "closed") return "closed-without-merge";

  if (row.facts.isDraft && !allowDraft) return "draft-pr";

  return row.facts.reviewDecision === "CHANGES_REQUESTED"
    ? "changes-requested"
    : null;
}

function gateBlocker(
  row: T.PrSnapshot,
  allowDraft: boolean
): T.MergeBlocker | null {
  const reason = gateReason(row, allowDraft);

  return reason === null ||
    (reason === "draft-pr" &&
      row.kind === "open" &&
      row.ci.kind === "ci-pending")
    ? null
    : { kind: "merge-gate", pr: row.context, reason };
}

function readyContribution(
  row: T.PrSnapshot,
  allowDraft: boolean
): T.ReadyPr | T.MergedPr | null {
  if (row.kind === "merged")
    return {
      kind: "merged-pr",
      context: row.context,
      mergedAt: row.facts.mergedAt,
    };

  if (
    row.kind !== "open" ||
    row.ci.kind !== "ci-clean" ||
    row.threads.length !== 0 ||
    conflictBlocker(row) !== null ||
    gateReason(row, allowDraft) !== null
  )
    return null;
  const reviewDecision = row.facts.reviewDecision;

  if (reviewDecision === "CHANGES_REQUESTED") return null;

  return {
    kind: "ready-pr",
    context: row.context,
    proof: {
      mergeability: "clear",
      threads: [],
      ci: row.ci,
      gate: {
        state: "OPEN",
        reviewDecision,
        draft: row.facts.isDraft ? "draft-allowed" : "not-draft",
      },
    },
  };
}

export function classifyPr(
  row: T.PrSnapshot,
  allowDraft = false
): T.PrDecision {
  for (const blocker of [
    conflictBlocker(row),
    threadBlocker(row),
    ciBlocker(row),
    gateBlocker(row, allowDraft),
  ])
    if (blocker !== null) return { kind: "blocker", blocker };

  if (row.kind === "open" && row.ci.kind === "ci-pending")
    return { kind: "waiting", frontier: row.context, pending: row.ci.pending };
  const ready = readyContribution(row, allowDraft);

  if (ready === null) throw new Error("snapshot has no classified decision");

  return ready.kind === "merged-pr"
    ? { kind: "merged", pr: ready }
    : { kind: "ready", pr: ready };
}

export function selectTierMajorStackDecision(
  rows: T.NonEmpty<T.PrSnapshot>,
  allowDraft = false
): T.StackDecision {
  for (const tier of [conflictBlocker, threadBlocker, ciBlocker])
    for (const row of rows) {
      const blocker = tier(row);

      if (blocker !== null) return { kind: "blocker", blocker };
    }

  for (const row of rows) {
    const blocker = gateBlocker(row, allowDraft);

    if (blocker !== null) return { kind: "blocker", blocker };
  }

  for (const row of rows)
    if (row.kind === "open" && row.ci.kind === "ci-pending")
      return {
        kind: "waiting",
        frontier: row.context,
        pending: row.ci.pending,
      };

  const prs = nonEmpty(
    rows
      .map((row) => readyContribution(row, allowDraft))
      .filter((row): row is T.ReadyPr | T.MergedPr => row !== null)
  );

  if (prs === null || prs.length !== rows.length)
    throw new Error("stack has no classified decision");

  return { kind: "clear", prs };
}

export const queryBackoffSeconds = (
  interval: number,
  failures: number
): number => Math.min(Math.max(interval, 60) * 2 ** (failures - 1), 300);

interface Envelope<M extends T.WatchMode> {
  readonly schemaVersion: 1;
  readonly sequence: number;
  readonly observedAt: string;
  readonly mode: M;
}

type Payload<V> = V extends unknown
  ? Omit<V, keyof Envelope<T.WatchMode>>
  : never;

type VerdictPayload = Payload<T.WatcherVerdict>;

export interface VerdictStamp<M extends T.WatchMode = T.WatchMode> {
  <const P extends VerdictPayload>(payload: P): Effect.Effect<Envelope<M> & P>;
  <const P extends VerdictPayload, M2 extends T.WatchMode>(
    payload: P,
    mode: M2
  ): Effect.Effect<Envelope<M2> & P>;
}

export function verdictFactory<M extends T.WatchMode>(
  clock: WatchClock,
  mode: M
): VerdictStamp<M> {
  let sequence = 0;
  function stamp<const P extends VerdictPayload>(
    payload: P
  ): Effect.Effect<Envelope<M> & P>;
  function stamp<const P extends VerdictPayload, M2 extends T.WatchMode>(
    payload: P,
    mode: M2
  ): Effect.Effect<Envelope<M2> & P>;
  function stamp<const P extends VerdictPayload>(
    payload: P,
    override?: T.WatchMode
  ): Effect.Effect<Envelope<T.WatchMode> & P> {
    return clock.observedAt.pipe(
      Effect.map((observedAt): Envelope<T.WatchMode> & P => {
        sequence += 1;

        return {
          schemaVersion: 1,
          sequence,
          observedAt,
          mode: override ?? mode,
          ...payload,
        };
      })
    );
  }

  return stamp;
}

function blockerVerdict(
  stamp: VerdictStamp,
  blocker: T.MergeBlocker
): Effect.Effect<T.BlockerVerdict> {
  switch (blocker.kind) {
    case "merge-conflicts":
      return stamp({ kind: "BLOCKER", terminal: true, exitCode: 2, blocker });
    case "review-threads":
      return stamp({ kind: "BLOCKER", terminal: true, exitCode: 3, blocker });
    case "failing-checks":
      return stamp({ kind: "BLOCKER", terminal: true, exitCode: 4, blocker });
    case "merge-gate":
      return stamp({ kind: "BLOCKER", terminal: true, exitCode: 6, blocker });
    default: {
      const exhaustive: never = blocker;

      return exhaustive;
    }
  }
}

export function statusQueryVerdict(
  stamp: VerdictStamp,
  failures: number,
  failure: T.QueryFailure
): Effect.Effect<T.BlockerVerdict> {
  return stamp({
    kind: "BLOCKER",
    terminal: true,
    exitCode: 7,
    blocker: { kind: "status-query", failures, failure },
  });
}

/** Clock seam: `now` is monotonic seconds, `observedAt` an ISO timestamp. */
export interface WatchClock {
  readonly now: Effect.Effect<number>;
  readonly observedAt: Effect.Effect<string>;
  readonly sleep: (seconds: number) => Effect.Effect<void>;
}

export interface RunDependencies {
  readonly reader: T.GitHubReader;
  readonly clock: WatchClock;
  readonly emit: (verdict: T.ProgressVerdict) => Effect.Effect<void, PlatformError>;
}

const deadlinePassed = (
  started: number,
  options: T.PollingOptions,
  now: number
): boolean => options.timeout > 0 && now - started >= options.timeout;

type StepResult<V> = Data.TaggedEnum<{
  readonly Terminal: { readonly verdict: V };
  readonly Sleep: {
    readonly seconds: number;
    readonly onDeadline?: Effect.Effect<V>;
  };
  readonly Continue: {};
}>;

const stepResult = <V>() => Data.taggedEnum<StepResult<V>>();

interface PollArgs<V> {
  readonly dependencies: RunDependencies;
  readonly options: T.PollingOptions;
  readonly stamp: VerdictStamp;
  readonly step: () => Effect.Effect<StepResult<V>, T.WatcherReadError>;
}

function pollUntilTerminal<V>(
  args: PollArgs<V>
): Effect.Effect<
  V | T.BlockerVerdict | T.TimeoutVerdict,
  PlatformError
> {
  return Effect.gen(function* () {
    const { clock } = args.dependencies;
    const Step = stepResult<V>();
    const started = yield* clock.now;

    const sleep = (seconds: number) =>
      Effect.gen(function* () {
        const remaining =
          args.options.timeout > 0
            ? Math.max(0, args.options.timeout - ((yield* clock.now) - started))
            : seconds;

        yield* clock.sleep(Math.min(seconds, remaining));
      });

    const deadlineNow = clock.now.pipe(
      Effect.map((now) => deadlinePassed(started, args.options, now))
    );

    const handleQueryError = (
      error: WatcherQueryError,
      failures: number
    ): Effect.Effect<V | T.BlockerVerdict | T.TimeoutVerdict, PlatformError> =>
      Effect.gen(function* () {
        if (!error.failure.retryable || failures >= args.options.maxQueryErrors)
          return yield* statusQueryVerdict(args.stamp, failures, error.failure);

        const retryInSeconds = queryBackoffSeconds(
          args.options.interval,
          failures
        );

        yield* args.dependencies.emit(
          yield* args.stamp({
            kind: "RETRY",
            terminal: false,
            failure: error.failure,
            consecutiveFailures: failures,
            retryInSeconds,
          })
        );

        if (yield* deadlineNow)
          return yield* args.stamp({
            kind: "TIMEOUT",
            terminal: true,
            exitCode: 5,
            reason: { kind: "status-unavailable", failure: error.failure },
          });

        yield* sleep(retryInSeconds);

        return yield* loop(failures);
      });

    const handleResult = (
      result: StepResult<V>
    ): Effect.Effect<V | T.BlockerVerdict | T.TimeoutVerdict, PlatformError> =>
      Step.$match(result, {
        Terminal: ({ verdict }) => Effect.succeed(verdict),
        Sleep: ({ onDeadline, seconds }) =>
          Effect.gen(function* () {
            if (onDeadline !== undefined && (yield* deadlineNow))
              return yield* onDeadline;

            yield* sleep(seconds);

            return yield* loop(0);
          }),
        Continue: () => loop(0),
      });

    const loop = (
      failures: number
    ): Effect.Effect<V | T.BlockerVerdict | T.TimeoutVerdict, PlatformError> =>
      args.step().pipe(
        Effect.flatMap(handleResult),
        Effect.catchTag("WatcherQueryError", (error) =>
          handleQueryError(error, failures + 1)
        )
      );

    return yield* loop(0);
  });
}

export const runSimple = Effect.fnUntraced(function* (args: {
  readonly dependencies: RunDependencies;
  readonly contexts: T.NonEmpty<T.PrContext>;
  readonly mode: T.WatchMode;
  readonly statusOnly: boolean;
  readonly options: T.PollingOptions;
}) {
  const stamp = verdictFactory(args.dependencies.clock, args.mode);
  const Step = stepResult<T.TerminalVerdict>();

  const step = (): Effect.Effect<
    StepResult<T.TerminalVerdict>,
    T.WatcherReadError
  > =>
    Effect.gen(function* () {
      const rows = yield* Effect.forEach(args.contexts, (context) =>
        readSnapshot({
          reader: args.dependencies.reader,
          context,
          pendingHistory: "include",
          allowDraft: args.options.allowDraft,
        })
      );

      const complete = nonEmpty(rows);

      if (complete === null)
        return yield* Effect.die(new Error("watch context cannot be empty"));

      if (args.statusOnly)
        return Step.Terminal({
          verdict: yield* stamp({
            kind: "STATUS",
            terminal: true,
            exitCode: 0,
            reason: "status-only",
            rows: complete,
          }),
        });

      if (args.mode === "queued-stack")
        return yield* Effect.die(
          new Error("queued-stack requires status-only in the simple runner")
        );

      if (args.mode === "stack")
        yield* args.dependencies.emit(
          yield* stamp(
            { kind: "STATUS", terminal: false, reason: "poll", rows: complete },
            args.mode
          )
        );

      const decision =
        args.mode === "single"
          ? classifyPr(complete[0], args.options.allowDraft)
          : selectTierMajorStackDecision(complete, args.options.allowDraft);

      if (decision.kind === "blocker")
        return Step.Terminal({
          verdict: yield* blockerVerdict(stamp, decision.blocker),
        });

      if (decision.kind === "ready" || decision.kind === "merged")
        return Step.Terminal({
          verdict: yield* stamp(
            {
              kind: "READY",
              terminal: true,
              exitCode: 0,
              scope: { kind: "single", pr: decision.pr },
            },
            args.mode
          ),
        });

      if (decision.kind === "clear")
        return Step.Terminal({
          verdict: yield* stamp(
            {
              kind: "READY",
              terminal: true,
              exitCode: 0,
              scope: { kind: "stack", prs: decision.prs },
            },
            args.mode
          ),
        });

      yield* args.dependencies.emit(
        yield* stamp({
          kind: "WAITING",
          terminal: false,
          frontier: decision.frontier,
          reason: { kind: "pending-checks", pending: decision.pending },
        })
      );

      return Step.Sleep({
        seconds: args.options.interval,
        onDeadline: stamp({
          kind: "TIMEOUT",
          terminal: true,
          exitCode: 5,
          reason: { kind: "pending-checks", pending: decision.pending },
        }),
      });
    });

  return yield* pollUntilTerminal({
    dependencies: args.dependencies,
    options: args.options,
    stamp,
    step,
  });
});

export type QueueWork = Data.TaggedEnum<{
  readonly WholeStackSweep: { readonly remaining: T.NonEmpty<T.PrContext> };
  readonly FrontierPoll: { readonly frontier: T.PrContext };
}>;

export const QueueWork = Data.taggedEnum<QueueWork>();

export interface QueueState {
  readonly queue: T.NonEmpty<T.PrContext>;
  readonly snapshots: ReadonlyMap<T.PrNumber, T.PrSnapshot>;
  readonly work: QueueWork | null;
  readonly nextSweepAt: number;
  readonly frontier: T.PrContext | null;
  readonly lastWaitKey: string | null;
  readonly startedAt: number;
}

export const createQueueState = (
  queue: T.NonEmpty<T.PrContext>,
  now: number
): QueueState => ({
  queue,
  snapshots: new Map(),
  work: QueueWork.WholeStackSweep({ remaining: queue }),
  nextSweepAt: now,
  frontier: null,
  lastWaitKey: null,
  startedAt: now,
});

const orderedRows = (state: QueueState): T.PrSnapshot[] =>
  state.queue.flatMap((context) => {
    const row = state.snapshots.get(context.number);

    return row === undefined ? [] : [row];
  });

const activeRows = (state: QueueState): T.PrSnapshot[] =>
  orderedRows(state).filter((row) => row.kind !== "merged");

export function planQueue(state: QueueState, now: number): QueueState {
  if (state.work !== null) return state;

  if (state.snapshots.size === 0 || now >= state.nextSweepAt) {
    const remaining = nonEmpty(
      state.queue.filter(
        (context) => state.snapshots.get(context.number)?.kind !== "merged"
      )
    );

    if (remaining !== null)
      return {
        ...state,
        work: QueueWork.WholeStackSweep({ remaining }),
      };
  }

  const frontier = activeRows(state)[0]?.context;

  return frontier === undefined
    ? state
    : { ...state, work: QueueWork.FrontierPoll({ frontier }) };
}

export interface QueueSnapshotResult {
  readonly state: QueueState;
  readonly completedSweepRows: T.NonEmpty<T.PrSnapshot> | null;
}

export function applyQueueSnapshot(
  state: QueueState,
  snapshot: T.PrSnapshot,
  now: number,
  options: T.PollingOptions
): QueueSnapshotResult {
  if (state.work === null) throw new Error("queue has no read in flight");
  const snapshots = new Map(state.snapshots);
  snapshots.set(snapshot.context.number, snapshot);
  const base = { ...state, snapshots };

  if (QueueWork.$is("FrontierPoll")(state.work))
    return { state: { ...base, work: null }, completedSweepRows: null };
  const [head, ...tail] = state.work.remaining;

  if (head.number !== snapshot.context.number)
    throw new Error("snapshot does not match sweep head");
  const remaining = nonEmpty(tail);

  if (remaining !== null)
    return {
      state: {
        ...base,
        work: QueueWork.WholeStackSweep({ remaining }),
      },
      completedSweepRows: null,
    };

  const rows = nonEmpty(
    state.queue.flatMap((context) => {
      const row = snapshots.get(context.number);

      return row === undefined ? [] : [row];
    })
  );

  if (rows === null || rows.length !== state.queue.length)
    throw new Error("sweep completed without every snapshot");

  return {
    state: { ...base, work: null, nextSweepAt: now + options.sweepInterval },
    completedSweepRows: rows,
  };
}

export type QueueEvaluation = Data.TaggedEnum<{
  readonly Complete: {
    readonly state: QueueState;
    readonly merged: T.NonEmpty<T.MergedPr>;
  };
  readonly Blocker: {
    readonly state: QueueState;
    readonly blocker: T.MergeBlocker;
  };
  readonly Advance: {
    readonly state: QueueState;
    readonly merged: T.PrContext;
    readonly frontier: T.PrContext;
    readonly remaining: number;
  };
  readonly Timeout: {
    readonly state: QueueState;
    readonly frontier: T.PrContext;
    readonly unmergedCount: number;
  };
  readonly Waiting: {
    readonly state: QueueState;
    readonly frontier: T.PrContext;
    readonly reason: T.WaitingReason;
    readonly emit: boolean;
  };
}>;

export const QueueEvaluation = Data.taggedEnum<QueueEvaluation>();

export function evaluateQueue(
  state: QueueState,
  now: number,
  options: T.PollingOptions
): QueueEvaluation {
  const active = activeRows(state);

  if (active.length === 0) {
    const merged = nonEmpty(
      orderedRows(state).flatMap((row) =>
        row.kind === "merged"
          ? [
              {
                kind: "merged-pr" as const,
                context: row.context,
                mergedAt: row.facts.mergedAt,
              },
            ]
          : []
      )
    );

    if (merged === null) throw new Error("empty queue cannot complete");

    return QueueEvaluation.Complete({ state, merged });
  }

  const rows = nonEmpty(active);

  if (rows === null) throw new Error("active queue cannot be empty");
  const decision = selectTierMajorStackDecision(rows, options.allowDraft);

  if (decision.kind === "blocker")
    return QueueEvaluation.Blocker({ state, blocker: decision.blocker });
  const frontier = rows[0].context;

  if (state.frontier !== null && state.frontier.number !== frontier.number)
    return QueueEvaluation.Advance({
      state: { ...state, frontier, lastWaitKey: null },
      merged: state.frontier,
      frontier,
      remaining: active.length,
    });

  if (deadlinePassed(state.startedAt, options, now))
    return QueueEvaluation.Timeout({
      state: { ...state, frontier },
      frontier,
      unmergedCount: active.length,
    });
  const row = rows[0];

  const pending =
    row.kind === "open" && row.ci.kind === "ci-pending" ? row.ci.pending : null;

  const reason: T.WaitingReason =
    pending === null
      ? { kind: "merge-queue", unmergedCount: active.length }
      : { kind: "pending-checks", pending };

  const key =
    reason.kind === "pending-checks"
      ? `pending:${frontier.number}:${reason.pending.length}`
      : `queue:${frontier.number}:${reason.unmergedCount}`;

  return QueueEvaluation.Waiting({
    state: { ...state, frontier, lastWaitKey: key },
    frontier,
    reason,
    emit: state.lastWaitKey !== key,
  });
}

export const runQueued = Effect.fnUntraced(function* (args: {
  readonly dependencies: RunDependencies;
  readonly contexts: T.NonEmpty<T.PrContext>;
  readonly options: T.PollingOptions;
}) {
  const { clock } = args.dependencies;
  const Step = stepResult<T.QueueTerminalVerdict>();
  let state = createQueueState(args.contexts, yield* clock.now);
  const stamp = verdictFactory(clock, "queued-stack");
  yield* args.dependencies.emit(
    yield* stamp({ kind: "QUEUE", terminal: false, queue: args.contexts })
  );

  const step = (): Effect.Effect<
    StepResult<T.QueueTerminalVerdict>,
    T.WatcherReadError
  > =>
    Effect.gen(function* () {
      state = planQueue(state, yield* clock.now);

      if (state.work === null) {
        const complete = evaluateQueue(state, yield* clock.now, args.options);

        if (!QueueEvaluation.$is("Complete")(complete))
          return yield* Effect.die(new Error("queue has no work while active"));

        return Step.Terminal({
          verdict: yield* stamp({
            kind: "COMPLETE",
            terminal: true,
            exitCode: 0,
            queue: state.queue,
            merged: complete.merged,
          }),
        });
      }

      const context = QueueWork.$is("WholeStackSweep")(state.work)
        ? state.work.remaining[0]
        : state.work.frontier;

      const snapshot = yield* readSnapshot({
        reader: args.dependencies.reader,
        context,
        pendingHistory: "omit",
        allowDraft: args.options.allowDraft,
      });

      const applied = applyQueueSnapshot(
        state,
        snapshot,
        yield* clock.now,
        args.options
      );

      state = applied.state;

      if (applied.completedSweepRows !== null)
        yield* args.dependencies.emit(
          yield* stamp({
            kind: "STATUS",
            terminal: false,
            reason: "whole-stack-sweep",
            rows: applied.completedSweepRows,
          })
        );

      if (state.work !== null) return Step.Continue();

      const evaluation = evaluateQueue(state, yield* clock.now, args.options);

      state = evaluation.state;

      return yield* QueueEvaluation.$match(evaluation, {
        Complete: ({ merged }) =>
          stamp({
            kind: "COMPLETE",
            terminal: true,
            exitCode: 0,
            queue: state.queue,
            merged,
          }).pipe(Effect.map((verdict) => Step.Terminal({ verdict }))),
        Blocker: ({ blocker }) =>
          blockerVerdict(stamp, blocker).pipe(
            Effect.map((verdict) => Step.Terminal({ verdict }))
          ),
        Advance: ({ merged, frontier, remaining }) =>
          stamp({
            kind: "ADVANCE",
            terminal: false,
            merged,
            frontier,
            remaining,
          }).pipe(
            Effect.flatMap((advance) =>
              args.dependencies.emit(advance)
            ),
            Effect.as(Step.Continue())
          ),
        Timeout: ({ frontier, unmergedCount }) =>
          stamp({
            kind: "TIMEOUT",
            terminal: true,
            exitCode: 5,
            reason: {
              kind: "queued-stack",
              frontier,
              unmergedCount,
            },
          }).pipe(Effect.map((verdict) => Step.Terminal({ verdict }))),
        Waiting: ({ emit, frontier, reason }) =>
          Effect.gen(function* () {
            if (emit)
              yield* args.dependencies.emit(
                yield* stamp({
                  kind: "WAITING",
                  terminal: false,
                  frontier,
                  reason,
                })
              );

            return Step.Sleep({ seconds: args.options.interval });
          }),
      });
    });

  return yield* pollUntilTerminal({
    dependencies: args.dependencies,
    options: args.options,
    stamp,
    step,
  });
});
