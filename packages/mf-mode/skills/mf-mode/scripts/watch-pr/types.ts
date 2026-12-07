import { Effect, Schema } from "effect";
import type { PlatformError } from "effect/PlatformError";

export const PrNumber = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.brand("PrNumber")
);

export type PrNumber = typeof PrNumber.Type;

export const parsePrNumber = Schema.decodeUnknownSync(PrNumber);

export type NonEmpty<T> = readonly [T, ...T[]];

export function nonEmpty<T>(items: readonly T[]): NonEmpty<T> | null {
  return items.length === 0 ? null : [items[0], ...items.slice(1)];
}

export const Repository = Schema.Struct({
  owner: Schema.String,
  repo: Schema.String,
});

export type Repository = typeof Repository.Type;

export const PrContext = Schema.Struct({
  ...Repository.fields,
  number: PrNumber,
});

export type PrContext = typeof PrContext.Type;

export type MergeStateStatus =
  | "BEHIND"
  | "BLOCKED"
  | "CLEAN"
  | "CONFLICTING"
  | "DIRTY"
  | "DRAFT"
  | "HAS_HOOKS"
  | "UNKNOWN"
  | "UNSTABLE";

export type RollupState =
  | "ERROR"
  | "EXPECTED"
  | "FAILURE"
  | "PENDING"
  | "SUCCESS"
  | null;

export type ReviewDecision =
  | "APPROVED"
  | "CHANGES_REQUESTED"
  | "REVIEW_REQUIRED"
  | null;

export const PullRequestFacts = Schema.Struct({
  context: PrContext,
  mergeable: Schema.Literals(["MERGEABLE", "CONFLICTING", "UNKNOWN"]),
  mergeStateStatus: Schema.Literals([
    "BEHIND",
    "BLOCKED",
    "CLEAN",
    "CONFLICTING",
    "DIRTY",
    "DRAFT",
    "HAS_HOOKS",
    "UNKNOWN",
    "UNSTABLE",
  ]),
  reviewDecision: Schema.NullOr(
    Schema.Literals(["APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED"])
  ),
  headRefOid: Schema.NullOr(Schema.String),
  headRefName: Schema.String,
  baseRefName: Schema.String,
  state: Schema.Literals(["OPEN", "CLOSED", "MERGED"]),
  mergedAt: Schema.NullOr(Schema.String),
  isDraft: Schema.Boolean,
});

export type PullRequestFacts = typeof PullRequestFacts.Type;

export const OpenPullRequest = Schema.Struct({
  number: PrNumber,
  isCrossRepository: Schema.Boolean,
  headRefName: Schema.String,
  baseRefName: Schema.String,
});

export type OpenPullRequest = typeof OpenPullRequest.Type;

export const ReviewComment = Schema.Struct({
  authorLogin: Schema.NullOr(Schema.String),
  body: Schema.String,
  path: Schema.NullOr(Schema.String),
  line: Schema.NullOr(Schema.Number),
  createdAt: Schema.String,
});

export type ReviewComment = typeof ReviewComment.Type;

export const ReviewThread = Schema.Struct({
  id: Schema.String,
  firstComment: Schema.NullOr(ReviewComment),
  isBugbot: Schema.Boolean,
  bugbotReviewPasses: Schema.Number,
});

export type ReviewThread = typeof ReviewThread.Type;

const CheckDetails = Schema.Struct({
  name: Schema.String,
  reportedState: Schema.String,
  description: Schema.String,
  link: Schema.String,
  workflow: Schema.String,
});


const PassedCheck = Schema.Struct({ ...CheckDetails.fields, kind: Schema.Literal("passed") });

const SkippedCheck = Schema.Struct({ ...CheckDetails.fields, kind: Schema.Literal("skipped") });

export const FailedCheck = Schema.Struct({ ...CheckDetails.fields, kind: Schema.Literal("failed") });

export const PendingCheck = Schema.Struct({ ...CheckDetails.fields, kind: Schema.Literal("pending") });

const CodeReviewGateCheck = Schema.Struct({
  ...CheckDetails.fields,
  kind: Schema.Literal("code-review-gate"),
  name: Schema.Literal("Code Review Gate"),
});

export const Check = Schema.Union([
  PassedCheck,
  SkippedCheck,
  FailedCheck,
  PendingCheck,
  CodeReviewGateCheck,
]).pipe(Schema.toTaggedUnion("kind"));

export type Check = typeof Check.Type;

export type FailedCheck = typeof FailedCheck.Type;

export type PendingCheck = typeof PendingCheck.Type;

export const CheckRead = Schema.Struct({
  source: Schema.Literals(["gh-pr-checks", "graphql-rollup"]),
  checks: Schema.NonEmptyArray(Check),
});

export type CheckRead = typeof CheckRead.Type;

export const CommitRollup = Schema.Struct({
  oid: Schema.String,
  state: Schema.NullOr(
    Schema.Literals(["ERROR", "EXPECTED", "FAILURE", "PENDING", "SUCCESS"])
  ),
});

export type CommitRollup = typeof CommitRollup.Type;

export const GitHubMergeRefusal = Schema.Struct({
  kind: Schema.Literal("refused"),
  mergeStateStatus: Schema.Literal("BLOCKED"),
  headRollupState: Schema.Literals(["ERROR", "FAILURE"]),
});

export type GitHubMergeRefusal = typeof GitHubMergeRefusal.Type;

export const GitHubMergeAllowed = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("allowed"),
    basis: Schema.Literal("merge-state"),
    mergeStateStatus: Schema.Literals([
      "BEHIND",
      "CLEAN",
      "CONFLICTING",
      "DIRTY",
      "DRAFT",
      "HAS_HOOKS",
      "UNKNOWN",
      "UNSTABLE",
    ]),
    headRollupState: Schema.NullOr(
      Schema.Literals(["ERROR", "EXPECTED", "FAILURE", "PENDING", "SUCCESS"])
    ),
  }),
  Schema.Struct({
    kind: Schema.Literal("allowed"),
    basis: Schema.Literal("rollup"),
    mergeStateStatus: Schema.Literal("BLOCKED"),
    headRollupState: Schema.NullOr(
      Schema.Literals(["EXPECTED", "PENDING", "SUCCESS"])
    ),
  }),
]);

export type GitHubMergeAllowed = typeof GitHubMergeAllowed.Type;

export const GitHubMergeAssessment = Schema.Union([
  GitHubMergeAllowed,
  GitHubMergeRefusal,
]);

export type GitHubMergeAssessment = typeof GitHubMergeAssessment.Type;

const CiBase = {
  source: CheckRead.fields.source,
  all: CheckRead.fields.checks,
  hadPreviousPassingCi: Schema.Boolean,
};

export const CiFailing = Schema.Struct({
  ...CiBase,
  kind: Schema.Literal("ci-failing"),
  failed: Schema.NonEmptyArray(FailedCheck),
  pending: Schema.Array(PendingCheck),
  github: GitHubMergeAssessment,
});

export type CiFailing = typeof CiFailing.Type;

export const CiGithubRejected = Schema.Struct({
  ...CiBase,
  kind: Schema.Literal("ci-github-rejected"),
  failed: Schema.Tuple([]),
  pending: Schema.Array(PendingCheck),
  github: GitHubMergeRefusal,
});

export type CiGithubRejected = typeof CiGithubRejected.Type;

export const CiPending = Schema.Struct({
  ...CiBase,
  kind: Schema.Literal("ci-pending"),
  failed: Schema.Tuple([]),
  pending: Schema.NonEmptyArray(PendingCheck),
});

export type CiPending = typeof CiPending.Type;

export const CiClean = Schema.Struct({
  ...CiBase,
  kind: Schema.Literal("ci-clean"),
  failed: Schema.Tuple([]),
  pending: Schema.Tuple([]),
  github: GitHubMergeAllowed,
});

export type CiClean = typeof CiClean.Type;

export const CiState = Schema.Union([
  CiFailing,
  CiGithubRejected,
  CiPending,
  CiClean,
]).pipe(Schema.toTaggedUnion("kind"));

export type CiState = typeof CiState.Type;

export const PrSnapshot = Schema.Union([
  Schema.Struct({
    kind: Schema.Literals(["merged", "closed"]),
    context: PrContext,
    facts: PullRequestFacts,
  }),
  Schema.Struct({
    kind: Schema.Literal("open"),
    context: PrContext,
    facts: PullRequestFacts,
    threads: Schema.Array(ReviewThread),
    ci: CiState,
    reviewAutomationRunning: Schema.Boolean,
  }),
]);

export type PrSnapshot = typeof PrSnapshot.Type;

export const ReadyPr = Schema.Struct({
  kind: Schema.Literal("ready-pr"),
  context: PrContext,
  proof: Schema.Struct({
    mergeability: Schema.Literal("clear"),
    threads: Schema.Tuple([]),
    ci: CiClean,
    gate: Schema.Struct({
      state: Schema.Literal("OPEN"),
      reviewDecision: Schema.NullOr(
        Schema.Literals(["APPROVED", "REVIEW_REQUIRED"])
      ),
      draft: Schema.Literals(["not-draft", "draft-allowed"]),
    }),
  }),
});

export type ReadyPr = typeof ReadyPr.Type;

export const MergedPr = Schema.Struct({
  kind: Schema.Literal("merged-pr"),
  context: PrContext,
  mergedAt: Schema.NullOr(Schema.String),
});

export type MergedPr = typeof MergedPr.Type;

export type MergeGateReason =
  | "closed-without-merge"
  | "draft-pr"
  | "changes-requested";

export const MergeBlocker = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("merge-conflicts"),
    pr: PrContext,
    facts: PullRequestFacts,
  }),
  Schema.Struct({
    kind: Schema.Literal("review-threads"),
    pr: PrContext,
    threads: Schema.NonEmptyArray(ReviewThread),
  }),
  Schema.Struct({
    kind: Schema.Literal("failing-checks"),
    pr: PrContext,
    ci: Schema.Union([CiFailing, CiGithubRejected]),
  }),
  Schema.Struct({
    kind: Schema.Literal("merge-gate"),
    pr: PrContext,
    reason: Schema.Literals([
      "closed-without-merge",
      "draft-pr",
      "changes-requested",
    ]),
  }),
]).pipe(Schema.toTaggedUnion("kind"));

export type MergeBlocker = typeof MergeBlocker.Type;

export const QueryFailure = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("json-parse"),
    retryable: Schema.Literal(true),
    detail: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("missing-key"),
    retryable: Schema.Literal(true),
    detail: Schema.String,
    rawValue: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal("command-exit"),
    retryable: Schema.Literal(true),
    detail: Schema.String,
    code: Schema.Number,
  }),
  Schema.Struct({
    kind: Schema.Literal("checks-unavailable"),
    retryable: Schema.Literal(true),
    detail: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal("invalid-context-url"),
    retryable: Schema.Literal(false),
    detail: Schema.String,
    rawValue: Schema.String,
  }),
]).pipe(Schema.toTaggedUnion("kind"));

export type QueryFailure = typeof QueryFailure.Type;

/**
 * `frontier` names the lowest unmerged PR that is actually waiting, and
 * `pending` is that PR's checks only. Pooling every row's pending under the
 * bottom PR's number misattributed upstack waits to the frontier.
 *
 * This decision serves single and `--stack` mode. Queued mode deliberately
 * reports its own merge frontier instead: when that PR is blocker-free it
 * emits a merge-queue wait that ignores upstack pending, because upstack
 * checks do not block the frontier's merge. That is the Python watcher's
 * contract, not an attribution bug.
 */
export const WaitingDecision = Schema.Struct({
  kind: Schema.Literal("waiting"),
  frontier: PrContext,
  pending: Schema.NonEmptyArray(PendingCheck),
});

export type WaitingDecision = typeof WaitingDecision.Type;

export const PrDecision = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("blocker"), blocker: MergeBlocker }),
  WaitingDecision,
  Schema.Struct({ kind: Schema.Literal("ready"), pr: ReadyPr }),
  Schema.Struct({ kind: Schema.Literal("merged"), pr: MergedPr }),
]);

export type PrDecision = typeof PrDecision.Type;

export const StackDecision = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("blocker"), blocker: MergeBlocker }),
  WaitingDecision,
  Schema.Struct({
    kind: Schema.Literal("clear"),
    prs: Schema.NonEmptyArray(Schema.Union([ReadyPr, MergedPr])),
  }),
]);

export type StackDecision = typeof StackDecision.Type;

export type WatchMode = "single" | "stack" | "queued-stack";

const EventBase = {
  schemaVersion: Schema.Literal(1),
  sequence: Schema.Number,
  observedAt: Schema.String,
};

export const WaitingReason = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("pending-checks"),
    pending: Schema.NonEmptyArray(PendingCheck),
  }),
  Schema.Struct({
    kind: Schema.Literal("merge-queue"),
    unmergedCount: Schema.Number,
  }),
]).pipe(Schema.toTaggedUnion("kind"));

export type WaitingReason = typeof WaitingReason.Type;

export const ProgressVerdict = Schema.Union([
  Schema.Struct({
    ...EventBase,
    kind: Schema.Literal("QUEUE"),
    mode: Schema.Literal("queued-stack"),
    terminal: Schema.Literal(false),
    queue: Schema.NonEmptyArray(PrContext),
  }),
  Schema.Struct({
    ...EventBase,
    kind: Schema.Literal("STATUS"),
    mode: Schema.Literals(["stack", "queued-stack"]),
    terminal: Schema.Literal(false),
    reason: Schema.Literals(["poll", "whole-stack-sweep"]),
    rows: Schema.NonEmptyArray(PrSnapshot),
  }),
  Schema.Struct({
    ...EventBase,
    kind: Schema.Literal("WAITING"),
    mode: Schema.Literals(["single", "stack", "queued-stack"]),
    terminal: Schema.Literal(false),
    frontier: PrContext,
    reason: WaitingReason,
  }),
  Schema.Struct({
    ...EventBase,
    kind: Schema.Literal("ADVANCE"),
    mode: Schema.Literal("queued-stack"),
    terminal: Schema.Literal(false),
    merged: PrContext,
    frontier: PrContext,
    remaining: Schema.Number,
  }),
  Schema.Struct({
    ...EventBase,
    kind: Schema.Literal("RETRY"),
    mode: Schema.Literals(["single", "stack", "queued-stack"]),
    terminal: Schema.Literal(false),
    failure: QueryFailure,
    consecutiveFailures: Schema.Number,
    retryInSeconds: Schema.Number,
  }),
]);

export type ProgressVerdict = typeof ProgressVerdict.Type;

export const BlockerVerdict = Schema.Union([
  Schema.Struct({
    ...EventBase,
    kind: Schema.Literal("BLOCKER"),
    mode: Schema.Literals(["single", "stack", "queued-stack"]),
    terminal: Schema.Literal(true),
    exitCode: Schema.Literal(2),
    blocker: Schema.Struct({
      kind: Schema.Literal("merge-conflicts"),
      pr: PrContext,
      facts: PullRequestFacts,
    }),
  }),
  Schema.Struct({
    ...EventBase,
    kind: Schema.Literal("BLOCKER"),
    mode: Schema.Literals(["single", "stack", "queued-stack"]),
    terminal: Schema.Literal(true),
    exitCode: Schema.Literal(3),
    blocker: Schema.Struct({
      kind: Schema.Literal("review-threads"),
      pr: PrContext,
      threads: Schema.NonEmptyArray(ReviewThread),
    }),
  }),
  Schema.Struct({
    ...EventBase,
    kind: Schema.Literal("BLOCKER"),
    mode: Schema.Literals(["single", "stack", "queued-stack"]),
    terminal: Schema.Literal(true),
    exitCode: Schema.Literal(4),
    blocker: Schema.Struct({
      kind: Schema.Literal("failing-checks"),
      pr: PrContext,
      ci: Schema.Union([CiFailing, CiGithubRejected]),
    }),
  }),
  Schema.Struct({
    ...EventBase,
    kind: Schema.Literal("BLOCKER"),
    mode: Schema.Literals(["single", "stack", "queued-stack"]),
    terminal: Schema.Literal(true),
    exitCode: Schema.Literal(6),
    blocker: Schema.Struct({
      kind: Schema.Literal("merge-gate"),
      pr: PrContext,
      reason: Schema.Literals([
        "closed-without-merge",
        "draft-pr",
        "changes-requested",
      ]),
    }),
  }),
  Schema.Struct({
    ...EventBase,
    kind: Schema.Literal("BLOCKER"),
    mode: Schema.Literals(["single", "stack", "queued-stack"]),
    terminal: Schema.Literal(true),
    exitCode: Schema.Literal(7),
    blocker: Schema.Struct({
      kind: Schema.Literal("status-query"),
      failures: Schema.Number,
      failure: QueryFailure,
    }),
  }),
]);

export type BlockerVerdict = typeof BlockerVerdict.Type;

export const TimeoutVerdict = Schema.Struct({
  ...EventBase,
  kind: Schema.Literal("TIMEOUT"),
  mode: Schema.Literals(["single", "stack", "queued-stack"]),
  terminal: Schema.Literal(true),
  exitCode: Schema.Literal(5),
  reason: Schema.Union([
    Schema.Struct({
      kind: Schema.Literal("pending-checks"),
      pending: Schema.NonEmptyArray(PendingCheck),
    }),
    Schema.Struct({
      kind: Schema.Literal("status-unavailable"),
      failure: QueryFailure,
    }),
    Schema.Struct({
      kind: Schema.Literal("queued-stack"),
      frontier: PrContext,
      unmergedCount: Schema.Number,
    }),
  ]),
});

export type TimeoutVerdict = typeof TimeoutVerdict.Type;

export const TerminalVerdict = Schema.Union([
  Schema.Struct({
    ...EventBase,
    kind: Schema.Literal("STATUS"),
    mode: Schema.Literals(["single", "stack", "queued-stack"]),
    terminal: Schema.Literal(true),
    exitCode: Schema.Literal(0),
    reason: Schema.Literal("status-only"),
    rows: Schema.NonEmptyArray(PrSnapshot),
  }),
  Schema.Struct({
    ...EventBase,
    kind: Schema.Literal("READY"),
    mode: Schema.Literals(["single", "stack"]),
    terminal: Schema.Literal(true),
    exitCode: Schema.Literal(0),
    scope: Schema.Union([
      Schema.Struct({
        kind: Schema.Literal("single"),
        pr: Schema.Union([ReadyPr, MergedPr]),
      }),
      Schema.Struct({
        kind: Schema.Literal("stack"),
        prs: Schema.NonEmptyArray(Schema.Union([ReadyPr, MergedPr])),
      }),
    ]),
  }),
  Schema.Struct({
    ...EventBase,
    kind: Schema.Literal("COMPLETE"),
    mode: Schema.Literal("queued-stack"),
    terminal: Schema.Literal(true),
    exitCode: Schema.Literal(0),
    queue: Schema.NonEmptyArray(PrContext),
    merged: Schema.NonEmptyArray(MergedPr),
  }),
  BlockerVerdict,
  TimeoutVerdict,
]);

export type TerminalVerdict = typeof TerminalVerdict.Type;

export const WatcherVerdict = Schema.Union([
  ProgressVerdict,
  TerminalVerdict,
]);

export type WatcherVerdict = typeof WatcherVerdict.Type;

export type ExitCode = TerminalVerdict["exitCode"];

export type QueueTerminalVerdict =
  | Extract<TerminalVerdict, { readonly kind: "COMPLETE" }>
  | BlockerVerdict
  | TimeoutVerdict;

export const ChecksFastPath = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("checks"),
    checks: Schema.Array(Check),
  }),
  Schema.Struct({
    kind: Schema.Literal("unusable"),
    exitCode: Schema.Number,
    stderr: Schema.String,
  }),
]).pipe(Schema.toTaggedUnion("kind"));

export type ChecksFastPath = typeof ChecksFastPath.Type;

export interface RollupPage {
  readonly checks: readonly Check[];
  readonly endCursor: string | null;
}

export interface RawReviewThread {
  readonly id: string;
  readonly firstComment: ReviewComment | null;
  readonly resolved: boolean;
}

export interface ReviewThreadPage {
  readonly threads: readonly RawReviewThread[];
  readonly endCursor: string | null;
}

/**
 * Reads GitHub state. Each method fails with a `WatcherQueryError` for
 * retryable or terminal query problems and a `PlatformError` when the
 * underlying command cannot be spawned.
 */
export interface GitHubReader {
  originRepo(): Effect.Effect<Repository | null, WatcherReadError>;
  currentPr(
    pr: PrNumber | null
  ): Effect.Effect<PrContext, WatcherReadError>;
  pullRequest(
    context: PrContext
  ): Effect.Effect<PullRequestFacts, WatcherReadError>;
  openPullRequests(
    repository: Repository
  ): Effect.Effect<readonly OpenPullRequest[], WatcherReadError>;
  checksFastPath(
    context: PrContext
  ): Effect.Effect<ChecksFastPath, WatcherReadError>;
  checkRollupPage(
    context: PrContext,
    after: string | null
  ): Effect.Effect<RollupPage, WatcherReadError>;
  reviewThreadPage(
    context: PrContext,
    after: string | null
  ): Effect.Effect<ReviewThreadPage, WatcherReadError>;
  commitRollups(
    context: PrContext
  ): Effect.Effect<readonly CommitRollup[], WatcherReadError>;
}

export interface PollingOptions {
  readonly interval: number;
  readonly sweepInterval: number;
  readonly timeout: number;
  readonly maxQueryErrors: number;
  readonly allowDraft: boolean;
}

export class WatcherQueryError extends Schema.TaggedError<WatcherQueryError>()(
  "WatcherQueryError",
  { failure: QueryFailure }
) {}

export type WatcherReadError = WatcherQueryError | PlatformError;
