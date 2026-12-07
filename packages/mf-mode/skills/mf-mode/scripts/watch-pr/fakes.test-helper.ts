import { Effect } from "effect";
import type {
  Check,
  ChecksFastPath,
  CommitRollup,
  GitHubReader,
  OpenPullRequest,
  PrContext,
  PullRequestFacts,
  RawReviewThread,
  Repository,
  ReviewThread,
  ReviewThreadPage,
  RollupPage,
} from "./types.ts";
import { parsePrNumber } from "./types.ts";

export interface FakeReaderOptions {
  readonly facts?: Partial<Omit<PullRequestFacts, "context">>;
  readonly fastPath?: ChecksFastPath;
  readonly rollupPages?: readonly RollupPage[];
  readonly threads?: readonly ReviewThread[];
  readonly threadPages?: readonly ReviewThreadPage[];
  readonly commitRollups?: readonly CommitRollup[];
  readonly openPullRequests?: readonly OpenPullRequest[];
  readonly origin?: Repository | null;
  readonly current?: PrContext;
}

function toRawThread(thread: ReviewThread): RawReviewThread {
  return { id: thread.id, firstComment: thread.firstComment, resolved: false };
}

export function passingCheck(name = "ci"): Check {
  return {
    kind: "passed",
    name,
    reportedState: "SUCCESS",
    description: "",
    link: "",
    workflow: "",
  };
}

export function pendingCheck(name = "ci"): Check {
  return {
    kind: "pending",
    name,
    reportedState: "PENDING",
    description: "",
    link: "",
    workflow: "",
  };
}

export function failedCheck(name = "ci"): Check {
  return {
    kind: "failed",
    name,
    reportedState: "FAILURE",
    description: "",
    link: "",
    workflow: "",
  };
}

export function fakeReader(
  options: FakeReaderOptions = {}
): GitHubReader & { readonly calls: readonly string[] } {
  const calls: string[] = [];

  const context = options.current ?? {
    owner: "owner",
    repo: "repo",
    number: parsePrNumber(1),
  };

  const defaults: PullRequestFacts = {
    context,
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

  let page = 0;
  let threadPage = 0;

  const record = <A>(call: string, value: () => A) =>
    Effect.sync(() => {
      calls.push(call);

      return value();
    });

  return {
    calls,
    originRepo: () =>
      record("originRepo", () =>
        options.origin === undefined
          ? { owner: "owner", repo: "repo" }
          : options.origin
      ),
    currentPr: (pr) =>
      record("currentPr", () => ({ ...context, number: pr ?? context.number })),
    pullRequest: (requested) =>
      record("pullRequest", () => ({
        ...defaults,
        ...options.facts,
        context: requested,
      })),
    openPullRequests: () =>
      record("openPullRequests", () => options.openPullRequests ?? []),
    checksFastPath: () =>
      record(
        "checksFastPath",
        (): ChecksFastPath =>
          options.fastPath ?? { kind: "checks", checks: [passingCheck()] }
      ),
    checkRollupPage: (_requested, after) =>
      record(
        `checkRollupPage:${after ?? "null"}`,
        (): RollupPage =>
          options.rollupPages?.[page++] ?? { checks: [], endCursor: null }
      ),
    reviewThreadPage: (_requested, after) =>
      record(
        `reviewThreadPage:${after ?? "null"}`,
        (): ReviewThreadPage =>
          options.threadPages?.[threadPage++] ?? {
            threads: (options.threads ?? []).map(toRawThread),
            endCursor: null,
          }
      ),
    commitRollups: () =>
      record(
        "commitRollups",
        () => options.commitRollups ?? [{ oid: "head", state: "SUCCESS" }]
      ),
  };
}
