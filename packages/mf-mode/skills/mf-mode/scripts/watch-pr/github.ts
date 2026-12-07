import { Context, Effect, Layer, Option, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import {
  PrNumber,
  WatcherQueryError,
  nonEmpty,
  type Check,
  type CheckRead,
  type ChecksFastPath,
  type CommitRollup,
  type GitHubReader,
  type MergeStateStatus,
  type NonEmpty,
  type OpenPullRequest,
  type PrContext,
  type PullRequestFacts,
  type RawReviewThread,
  type ReviewComment,
  type ReviewThread,
  type ReviewThreadPage,
  type Repository,
  type RollupPage,
  type QueryFailure,
} from "./types.ts";

export const REVIEW_THREADS_QUERY =
  "\nquery ReviewThreads($owner: String!, $repo: String!, $pr: Int!, $after: String) {\n  repository(owner: $owner, name: $repo) {\n    pullRequest(number: $pr) {\n      reviewThreads(first: 100, after: $after) {\n        pageInfo {\n          hasNextPage\n          endCursor\n        }\n        nodes {\n          id\n          isResolved\n          comments(first: 10) {\n            nodes {\n              body\n              createdAt\n              path\n              line\n              author { login }\n            }\n          }\n        }\n      }\n    }\n  }\n}\n";

export const PR_COMMIT_STATUS_QUERY =
  "\nquery PrCommitStatuses($owner: String!, $repo: String!, $pr: Int!) {\n  repository(owner: $owner, name: $repo) {\n    pullRequest(number: $pr) {\n      commits(last: 50) {\n        nodes {\n          commit {\n            oid\n            statusCheckRollup {\n              state\n            }\n          }\n        }\n      }\n    }\n  }\n}\n";

export const PR_CHECK_ROLLUP_QUERY =
  "\nquery PrCheckRollup($owner: String!, $repo: String!, $pr: Int!, $after: String) {\n  repository(owner: $owner, name: $repo) {\n    pullRequest(number: $pr) {\n      commits(last: 1) {\n        nodes {\n          commit {\n            statusCheckRollup {\n              contexts(first: 100, after: $after) {\n                pageInfo {\n                  hasNextPage\n                  endCursor\n                }\n                nodes {\n                  __typename\n                  ... on CheckRun {\n                    name\n                    status\n                    conclusion\n                    detailsUrl\n                  }\n                  ... on StatusContext {\n                    context\n                    state\n                    targetUrl\n                  }\n                }\n              }\n            }\n          }\n        }\n      }\n    }\n  }\n}\n";

interface CommandResult {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

type Spawner = ChildProcessSpawner.ChildProcessSpawner["Service"];

const JsonRecord = Schema.Record(Schema.String, Schema.Json);

const isJsonRecord = Schema.is(JsonRecord);

const isJsonArray = Schema.is(Schema.Array(Schema.Json));

const isJsonString = Schema.is(Schema.String);

const isJsonBoolean = Schema.is(Schema.Boolean);

const isJsonInteger = Schema.is(Schema.Int);

const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const decodeJson = Schema.decodeUnknownEffect(
  Schema.fromJsonString(Schema.Json)
);

const firstLine = (value: string): string =>
  value.trim().split(/\r?\n/, 1)[0]?.slice(0, 240) ?? "";

// GraphQL wire key; a dunder name is a payload field, not a local identifier.
const TYPENAME_KEY = "__typename";

const run = Effect.fnUntraced(function* (
  spawner: Spawner,
  argv: readonly [string, ...string[]]
) {
  return yield* Effect.gen(function* () {
      const handle = yield* spawner.spawn(
        ChildProcess.make(argv[0], argv.slice(1))
      );

      const [stdout, stderr, code] = yield* Effect.all(
        [
          Stream.mkString(Stream.decodeText(handle.stdout)),
          Stream.mkString(Stream.decodeText(handle.stderr)),
          handle.exitCode,
        ],
        { concurrency: "unbounded" }
      );

      return { code, stdout, stderr } satisfies CommandResult;
    }).pipe(Effect.scoped);
});

const parseJson = Effect.fnUntraced(function* (text: string, label: string) {
  return yield* decodeJson(text).pipe(
    Effect.mapError(
      (error) =>
        new WatcherQueryError({
          failure: {
            kind: "json-parse",
            retryable: true,
            detail: `${label}: ${error.message}`,
          },
        })
    )
  );
});

const runJson = Effect.fnUntraced(function* (
  spawner: Spawner,
  argv: readonly [string, ...string[]]
) {
  const result = yield* run(spawner, argv);

  if (result.code !== 0)
    return yield* Effect.fail(new WatcherQueryError({
      failure: {
        kind: "command-exit",
        retryable: true,
        code: result.code,
        detail:
          firstLine(result.stderr) || `${argv.join(" ")} exited ${result.code}`,
      },
    }));

  return yield* parseJson(result.stdout, argv.join(" "));
});

const raw = (value: Schema.Json): string => encodeJson(value);

const missingError = (path: string, value?: Schema.Json | undefined): WatcherQueryError => {
  const failure: QueryFailure =
    value === undefined
      ? {
          kind: "missing-key",
          retryable: true,
          detail: `missing ${path}`,
        }
      : {
          kind: "missing-key",
          retryable: true,
          detail: `invalid ${path}: ${raw(value)}`,
          rawValue: raw(value),
        };

  return new WatcherQueryError({ failure });
};

const missing = (path: string, value?: Schema.Json | undefined) =>
  Effect.fail(missingError(path, value));

const record = Effect.fnUntraced(function* (value: Schema.Json | undefined, path: string) {
  if (!isJsonRecord(value) || isJsonArray(value)) return yield* missing(path, value);

  return value;
});

const list = Effect.fnUntraced(function* (value: Schema.Json | undefined, path: string) {
  if (!isJsonArray(value)) return yield* missing(path, value);

  return value;
});

const at = Effect.fnUntraced(function* (
  value: Schema.Json,
  path: readonly string[]
) {
  let current = value;

  for (const key of path) {
    const object = yield* record(current, path.join("."));

    if (!(key in object)) return yield* missing(path.join("."));
    current = object[key];
  }

  return current;
});

const string = Effect.fnUntraced(function* (value: Schema.Json | undefined, path: string) {
  if (!isJsonString(value)) return yield* missing(path, value);

  return value;
});

const optionalString = Effect.fnUntraced(function* (
  value: Schema.Json | undefined,
  path: string
) {
  return value === null ? null : yield* string(value, path);
});

const enumValue = <const V extends readonly string[]>(
  value: Schema.Json | undefined,
  values: V,
  path: string
): Effect.Effect<V[number], WatcherQueryError> => {
  const match = isJsonString(value)
    ? values.find((candidate) => candidate === value)
    : undefined;

  return match === undefined ? missing(path, value) : Effect.succeed(match);
};

const nullableEnum = <const V extends readonly string[]>(
  value: Schema.Json | undefined,
  values: V,
  path: string
): Effect.Effect<V[number] | null, WatcherQueryError> =>
  value === null
    ? Effect.succeed(null)
    : enumValue(value, values, path);

const MERGE_STATES = [
  "BEHIND",
  "BLOCKED",
  "CLEAN",
  "CONFLICTING",
  "DIRTY",
  "DRAFT",
  "HAS_HOOKS",
  "UNKNOWN",
  "UNSTABLE",
] as const satisfies readonly MergeStateStatus[];

const ROLLUP_STATES = [
  "ERROR",
  "EXPECTED",
  "FAILURE",
  "PENDING",
  "SUCCESS",
] as const;

const REVIEW_DECISIONS = [
  "APPROVED",
  "CHANGES_REQUESTED",
  "REVIEW_REQUIRED",
] as const;

// `gh pr view` reports no review decision as "", not null. Only this field does
// it, so the normalization stays here rather than in nullableEnum, where it
// would stop a genuinely unexpected rollup state from failing closed.
const reviewDecision = (value: Schema.Json | undefined) =>
  nullableEnum(value === "" ? null : value, REVIEW_DECISIONS, "pull request.reviewDecision");

const parseRemote = (value: string): Repository | null => {
  let normalized = value.trim();

  if (normalized.startsWith("git@github.com:"))
    normalized = `https://github.com/${normalized.slice(15)}`;

  if (normalized.startsWith("ssh://git@github.com/"))
    normalized = `https://github.com/${normalized.slice(21)}`;

  if (!URL.canParse(normalized)) return null;

  const url = new URL(normalized);

  const parts = url.pathname.replace(/\.git$/, "").split("/").filter(Boolean);

  if (
    url.protocol !== "https:" ||
    url.hostname !== "github.com" ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    parts.length !== 2
  )
    return null;

  return { owner: parts[0], repo: parts[1] };
};

const parsePrUrl = (value: string): Effect.Effect<PrContext, WatcherQueryError> => {
  const invalid = (reason: string) =>
    new WatcherQueryError({
      failure: {
        kind: "invalid-context-url",
        retryable: false,
        rawValue: value,
        detail: `could not infer owner/repo from PR URL: ${value} (${reason})`,
      },
    });

  if (!URL.canParse(value))
    return Effect.fail(invalid("Invalid URL"));

  const url = new URL(value);
  const parts = url.pathname.split("/").filter(Boolean);

  if (
    url.protocol !== "https:" ||
    url.hostname !== "github.com" ||
    url.port ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    parts.length !== 4 ||
    parts[2] !== "pull"
  )
    return Effect.fail(invalid("not a canonical GitHub pull URL"));

  const number = parsePrNumberOption(Number(parts[3]));

  if (Option.isNone(number))
    return Effect.fail(invalid("not a canonical GitHub pull URL"));

  return Effect.succeed({ owner: parts[0], repo: parts[1], number: number.value });
};

const parsePrNumberOption = Schema.decodeUnknownOption(PrNumber);

const checkDetails = Effect.fnUntraced(function* (
  value: Schema.Json,
  nameKey: string
) {
  const object = yield* record(value, "check");
  const name = yield* string(object[nameKey], nameKey);

  return {
    name,
    description: isJsonString(object.description) ? object.description : "",
    link: isJsonString(object.link)
      ? object.link
      : isJsonString(object.detailsUrl)
        ? object.detailsUrl
        : "",
    workflow: isJsonString(object.workflow) ? object.workflow : "",
  };
});

export const parseFastCheck = Effect.fnUntraced(function* (value: Schema.Json) {
  const object = yield* record(value, "check");
  const details = yield* checkDetails(object, "name");
  const state = (yield* string(object.state, "check.state")).toUpperCase();
  const bucket = yield* string(object.bucket, "check.bucket");

  if (state === "ACTION_REQUIRED") return gateOr("failed", details, state);

  if (bucket === "fail" || ["FAILURE", "ERROR"].includes(state))
    return { ...details, kind: "failed", reportedState: state } satisfies Check;

  if (bucket === "pending") return gateOr("pending", details, state);

  if (bucket === "pass")
    return { ...details, kind: "passed", reportedState: state } satisfies Check;

  if (bucket === "skipping")
    return { ...details, kind: "skipped", reportedState: state } satisfies Check;

  return { ...details, kind: "failed", reportedState: state } satisfies Check;
});

// Every read path classifies the owner-approval gate here, so the rule has one
// home. A gate that is pending or waits on an owner approval must not count as
// pending or failed, or the watcher waits on a human.
function gateOr(
  kind: "pending" | "failed",
  details: {
    readonly name: string;
    readonly description: string;
    readonly link: string;
    readonly workflow: string;
  },
  reportedState: string
): Check {
  return details.name === "Code Review Gate"
    ? {
        ...details,
        kind: "code-review-gate",
        name: "Code Review Gate",
        reportedState,
      }
    : { ...details, kind, reportedState };
}

export const mapRollupNode = Effect.fnUntraced(function* (value: Schema.Json) {
  const object = yield* record(value, "rollup node");
  const typename = object[TYPENAME_KEY];

  if (typename !== "CheckRun" && typename !== "StatusContext")
    return null;

  const details = yield* checkDetails(
    object,
    typename === "CheckRun" ? "name" : "context"
  );

  const link = isJsonString(object.targetUrl) ? object.targetUrl : details.link;

  if (typename === "CheckRun") {
    const status = isJsonString(object.status) ? object.status.toUpperCase() : "";

    const conclusion = isJsonString(object.conclusion)
      ? object.conclusion.toUpperCase()
      : "";

    if (status !== "COMPLETED")
      return gateOr("pending", { ...details, link }, "PENDING");

    if (conclusion === "SUCCESS")
      return { ...details, link, kind: "passed", reportedState: "SUCCESS" } satisfies Check;

    if (conclusion === "NEUTRAL" || conclusion === "SKIPPED")
      return { ...details, link, kind: "skipped", reportedState: conclusion } satisfies Check;

    if (conclusion === "ACTION_REQUIRED")
      return gateOr("failed", { ...details, link }, conclusion);

    return { ...details, link, kind: "failed", reportedState: "FAILURE" } satisfies Check;
  }

  const state = isJsonString(object.state) ? object.state.toUpperCase() : "";

  if (state === "PENDING" || state === "EXPECTED")
    return gateOr("pending", { ...details, link }, "PENDING");

  return state === "SUCCESS"
    ? ({ ...details, link, kind: "passed", reportedState: state } satisfies Check)
    : ({ ...details, link, kind: "failed", reportedState: state || "FAILURE" } satisfies Check);
});

const parseComment = Effect.fnUntraced(function* (value: Schema.Json) {
  const object = yield* record(value, "review comment");

  const author =
    object.author === null
      ? null
      : yield* record(object.author, "review comment.author");

  const authorLogin =
    author === null
      ? null
      : yield* optionalString(author.login, "review comment.author.login");

  return {
    authorLogin,
    body: yield* string(object.body, "review comment.body"),
    path: yield* optionalString(object.path, "review comment.path"),
    line:
      object.line === null
        ? null
        : isJsonInteger(object.line)
          ? object.line
          : yield* missing("review comment.line", object.line),
    createdAt: yield* string(object.createdAt, "review comment.createdAt"),
  } satisfies ReviewComment;
});

function isBugbot(comment: ReviewComment | null): boolean {
  if (comment === null) return false;
  const author = (comment.authorLogin ?? "").toLowerCase();
  const body = comment.body.toLowerCase();

  return (
    author.includes("bugbot") ||
    (author === "cursor" &&
      [
        "bugbot",
        "cursor_automation_id",
        "agentic security review",
        "description start",
        "severity",
      ].some((token) => body.includes(token)))
  );
}

function passKey(comment: ReviewComment | null): string | null {
  if (comment === null) return null;

  for (const pattern of [
    /RUN_ID:\s*([a-zA-Z0-9_.:-]+)/,
    /CURSOR_AUTOMATION_ID:\s*([a-zA-Z0-9_.:-]+)/,
  ]) {
    const match = pattern.exec(comment.body);

    if (match?.[1]) return match[1];
  }

  return null;
}

export const parseReviewThreadPage = Effect.fnUntraced(function* (
  value: Schema.Json
) {
  const reviewThreads = yield* record(
    yield* at(value, ["data", "repository", "pullRequest", "reviewThreads"]),
    "reviewThreads"
  );

  const nodes = yield* list(reviewThreads.nodes, "reviewThreads.nodes");
  const threads: RawReviewThread[] = [];

  for (const node of nodes) {
    const thread = yield* record(node, "review thread");

    if (!isJsonBoolean(thread.isResolved))
      return yield* missing("review thread.isResolved", thread.isResolved);

    const comments = yield* list(
      yield* at(thread, ["comments", "nodes"]),
      "review thread.comments.nodes"
    );

    threads.push({
      id: yield* string(thread.id, "review thread.id"),
      firstComment:
        comments.length === 0 ? null : yield* parseComment(comments[0]),
      resolved: thread.isResolved,
    });
  }

  const page = yield* record(reviewThreads.pageInfo, "reviewThreads.pageInfo");

  if (!isJsonBoolean(page.hasNextPage))
    return yield* missing("reviewThreads.pageInfo.hasNextPage", page.hasNextPage);

  const cursor = yield* optionalString(
    page.endCursor,
    "reviewThreads.pageInfo.endCursor"
  );

  return {
    threads,
    endCursor: page.hasNextPage && cursor ? cursor : null,
  } satisfies ReviewThreadPage;
});

export function buildReviewThreads(
  threads: readonly RawReviewThread[]
): readonly ReviewThread[] {
  const keys = new Set<string>();
  let keyless = false;

  for (const thread of threads) {
    if (!isBugbot(thread.firstComment)) continue;
    const key = passKey(thread.firstComment);

    if (key === null) keyless = true;
    else keys.add(key);
  }

  const passes = keys.size > 0 ? keys.size : keyless ? 1 : 0;

  return threads.flatMap(({ id, firstComment, resolved }) =>
    resolved
      ? []
      : [
          {
            id,
            firstComment,
            isBugbot: isBugbot(firstComment),
            bugbotReviewPasses: passes,
          },
        ]
  );
}

export const parsePullRequest = Effect.fnUntraced(function* (
  value: Schema.Json,
  context: PrContext
) {
  const object = yield* record(value, "pull request");

  if (!isJsonBoolean(object.isDraft))
    return yield* missing("pull request.isDraft", object.isDraft);

  return {
    context,
    mergeable: yield* enumValue(
      object.mergeable,
      ["MERGEABLE", "CONFLICTING", "UNKNOWN"] as const,
      "pull request.mergeable"
    ),
    mergeStateStatus: yield* enumValue(
      object.mergeStateStatus,
      MERGE_STATES,
      "pull request.mergeStateStatus"
    ),
    reviewDecision: yield* reviewDecision(object.reviewDecision),
    headRefOid: yield* optionalString(object.headRefOid, "pull request.headRefOid"),
    headRefName: yield* string(object.headRefName, "pull request.headRefName"),
    baseRefName: yield* string(object.baseRefName, "pull request.baseRefName"),
    state: yield* enumValue(
      object.state,
      ["OPEN", "CLOSED", "MERGED"] as const,
      "pull request.state"
    ),
    mergedAt: yield* optionalString(object.mergedAt, "pull request.mergedAt"),
    isDraft: object.isDraft,
  } satisfies PullRequestFacts;
});

function graphqlArgs(query: string, context: PrContext): [string, ...string[]] {
  return [
    "gh",
    "api",
    "graphql",
    "-f",
    `query=${query}`,
    "-f",
    `owner=${context.owner}`,
    "-f",
    `repo=${context.repo}`,
    "-F",
    `pr=${context.number}`,
  ];
}

const fastChecks = Effect.fnUntraced(function* (stdout: string) {
  const value = yield* parseJson(stdout, "gh pr checks");

  if (!isJsonArray(value)) return null;

  return yield* Effect.forEach(value, parseFastCheck);
});

/** Builds the GitHub reader over the spawner the caller provides. */
export function makeGitHubReader(spawner: Spawner): GitHubReader {
  return {
    originRepo: Effect.fn("GitHubReader.originRepo")(function* () {
      const result = yield* run(spawner, ["git", "remote", "get-url", "origin"]);

      return result.code === 0 ? parseRemote(result.stdout) : null;
    }),
    currentPr: Effect.fn("GitHubReader.currentPr")(function* (pr) {
      const argv: [string, ...string[]] = ["gh", "pr", "view"];

      if (pr !== null) argv.push(String(pr));
      argv.push("--json", "number,url");

      const object = yield* record(yield* runJson(spawner, argv), "current PR");

      const parsed = yield* parsePrUrl(
        yield* string(object.url, "current PR.url")
      );

      const number = pr ?? (yield* parsePrNumberOr(object.number));

      return { ...parsed, number };
    }),
    pullRequest: Effect.fn("GitHubReader.pullRequest")(function* (context) {
      return yield* parsePullRequest(
        yield* runJson(spawner, [
          "gh",
          "pr",
          "view",
          String(context.number),
          "--repo",
          `${context.owner}/${context.repo}`,
          "--json",
          "mergeable,mergeStateStatus,reviewDecision,headRefOid,headRefName,baseRefName,state,mergedAt,isDraft",
        ]),
        context
      );
    }),
    openPullRequests: Effect.fn("GitHubReader.openPullRequests")(function* (
      repository
    ) {
      const value = yield* runJson(spawner, [
        "gh",
        "pr",
        "list",
        "--repo",
        `${repository.owner}/${repository.repo}`,
        "--state",
        "open",
        "--limit",
        "300",
        "--json",
        "number,headRefName,baseRefName,isCrossRepository",
      ]);

      const items = yield* list(value, "open PRs");

      return yield* Effect.forEach(items, (item, index) =>
        Effect.gen(function* () {
          const object = yield* record(item, `open PRs[${index}]`);

          if (!isJsonBoolean(object.isCrossRepository))
            return yield* missing(
              `open PRs[${index}].isCrossRepository`,
              object.isCrossRepository
            );

          return {
            isCrossRepository: object.isCrossRepository,
            number: yield* parsePrNumberOr(
              object.number,
              `open PRs[${index}].number`
            ),
            headRefName: yield* string(
              object.headRefName,
              `open PRs[${index}].headRefName`
            ),
            baseRefName: yield* string(
              object.baseRefName,
              `open PRs[${index}].baseRefName`
            ),
          } satisfies OpenPullRequest;
        })
      );
    }),
    checksFastPath: Effect.fn("GitHubReader.checksFastPath")(function* (context) {
      const result = yield* run(spawner, [
        "gh",
        "pr",
        "checks",
        String(context.number),
        "--repo",
        `${context.owner}/${context.repo}`,
        "--json",
        "name,state,description,link,workflow,bucket",
      ]);

      if ([0, 1, 8].includes(result.code) && result.stdout.trim()) {
        const checks = yield* fastChecks(result.stdout).pipe(
          Effect.catchTag("WatcherQueryError", () => Effect.succeed(null))
        );

        if (checks !== null) return { kind: "checks", checks } satisfies ChecksFastPath;
      }

      return {
        kind: "unusable",
        exitCode: result.code,
        stderr: result.stderr,
      } satisfies ChecksFastPath;
    }),
    checkRollupPage: Effect.fn("GitHubReader.checkRollupPage")(function* (
      context,
      after
    ) {
      const argv = graphqlArgs(PR_CHECK_ROLLUP_QUERY, context);

      if (after !== null) argv.push("-f", `after=${after}`);
      const value = yield* runJson(spawner, argv);

      const commits = yield* list(
        yield* at(value, ["data", "repository", "pullRequest", "commits", "nodes"]),
        "commits.nodes"
      );

      if (commits.length === 0) return { checks: [], endCursor: null } satisfies RollupPage;

      const commit = yield* record(
        yield* at(commits[commits.length - 1], ["commit"]),
        "commit"
      );

      if (commit.statusCheckRollup === null)
        return { checks: [], endCursor: null } satisfies RollupPage;

      const contexts = yield* record(
        yield* at(commit, ["statusCheckRollup", "contexts"]),
        "contexts"
      );

      const nodes = yield* list(contexts.nodes, "contexts.nodes");
      const mapped = yield* Effect.forEach(nodes, mapRollupNode);
      const checks = mapped.flatMap((check) => (check === null ? [] : [check]));

      const page = yield* record(contexts.pageInfo, "contexts.pageInfo");

      if (!isJsonBoolean(page.hasNextPage))
        return yield* missing(
          "contexts.pageInfo.hasNextPage",
          page.hasNextPage
        );

      const cursor = yield* optionalString(
        page.endCursor,
        "contexts.pageInfo.endCursor"
      );

      return {
        checks,
        endCursor: page.hasNextPage && cursor ? cursor : null,
      } satisfies RollupPage;
    }),
    reviewThreadPage: Effect.fn("GitHubReader.reviewThreadPage")(function* (
      context,
      after
    ) {
      const argv = graphqlArgs(REVIEW_THREADS_QUERY, context);

      if (after !== null) argv.push("-f", `after=${after}`);

      return yield* parseReviewThreadPage(yield* runJson(spawner, argv));
    }),
    commitRollups: Effect.fn("GitHubReader.commitRollups")(function* (context) {
      const value = yield* runJson(
        spawner,
        graphqlArgs(PR_COMMIT_STATUS_QUERY, context)
      );

      const commits = yield* list(
        yield* at(value, ["data", "repository", "pullRequest", "commits", "nodes"]),
        "commits.nodes"
      );

      return yield* Effect.forEach(commits, (item, index) =>
        Effect.gen(function* () {
          const commit = yield* record(
            yield* at(item, ["commit"]),
            `commits[${index}].commit`
          );

          const rollup = commit.statusCheckRollup ?? null;

          return {
            oid: yield* string(commit.oid, `commits[${index}].oid`),
            state:
              rollup === null
                ? null
                : yield* nullableEnum(
                    yield* at(rollup, ["state"]),
                    ROLLUP_STATES,
                    `commits[${index}].statusCheckRollup.state`
                  ),
          } satisfies CommitRollup;
        })
      );
    }),
  };
}

/** The GitHub reader the watcher depends on; tests substitute a fake. */
export class GitHubReaderService extends Context.Service<
  GitHubReaderService,
  GitHubReader
>()("watch-pr/GitHubReader") {}

/** Live reader built on the platform `ChildProcessSpawner`. */
export const GitHubReaderLive = Layer.effect(
  GitHubReaderService,
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    return GitHubReaderService.of(makeGitHubReader(spawner));
  })
);

const parsePrNumberOr = Effect.fnUntraced(function* (
  value: Schema.Json,
  path = "current PR.number"
) {
  const parsed = isJsonInteger(value) ? parsePrNumberOption(value) : Option.none();

  return Option.isSome(parsed)
    ? parsed.value
    : yield* missing(path, value);
});

export const resolveChecks = Effect.fnUntraced(function* (
  reader: GitHubReader,
  context: PrContext
) {
  const fast = yield* reader.checksFastPath(context);
  const direct = fast.kind === "checks" ? nonEmpty(fast.checks) : null;

  if (direct !== null) return { source: "gh-pr-checks", checks: direct } satisfies CheckRead;

  const checks: Check[] = [];
  let after: string | null = null;

  do {
    const page: RollupPage = yield* reader.checkRollupPage(context, after);
    checks.push(...page.checks);
    after = page.endCursor;
  } while (after !== null);

  const fallback = nonEmpty(checks);

  if (fallback !== null)
    return { source: "graphql-rollup", checks: fallback } satisfies CheckRead;

  const suffix =
    fast.kind === "unusable"
      ? `fast path exit=${fast.exitCode}; GraphQL rollup was empty${firstLine(fast.stderr) ? `; ${firstLine(fast.stderr)}` : ""}`
      : "fast path and GraphQL rollup were empty";

  return yield* Effect.fail(
    new WatcherQueryError({
      failure: {
        kind: "checks-unavailable",
        retryable: true,
        detail: `could not read PR checks: ${suffix}`,
      },
    })
  );
});

export const resolveReviewThreads = Effect.fnUntraced(function* (
  reader: GitHubReader,
  context: PrContext
) {
  const threads: RawReviewThread[] = [];
  let after: string | null = null;

  do {
    const page: ReviewThreadPage = yield* reader.reviewThreadPage(context, after);
    threads.push(...page.threads);
    after = page.endCursor;
  } while (after !== null);

  return buildReviewThreads(threads);
});

export const resolveContext = Effect.fnUntraced(function* (args: {
  readonly reader: GitHubReader;
  readonly owner: string | null;
  readonly repo: string | null;
  readonly pr: PrNumber | null;
}) {
  if (args.pr !== null && args.owner !== null && args.repo !== null)
    return { owner: args.owner, repo: args.repo, number: args.pr } satisfies PrContext;

  if (args.pr !== null) {
    const origin = yield* args.reader.originRepo();

    if (origin !== null)
      return {
        owner: args.owner ?? origin.owner,
        repo: args.repo ?? origin.repo,
        number: args.pr,
      } satisfies PrContext;
  }

  const inferred = yield* args.reader.currentPr(args.pr);

  return {
    owner: args.owner ?? inferred.owner,
    repo: args.repo ?? inferred.repo,
    number: args.pr ?? inferred.number,
  } satisfies PrContext;
});

export function orderStack(
  context: PrContext,
  open: readonly OpenPullRequest[]
): NonEmpty<PrContext> {
  const byNumber = new Map(open.map((pr) => [pr.number, pr]));

  // A base ref belongs to this repository. A fork head with the same name
  // cannot be its parent, even when that name is the default branch.
  const byHead = new Map(
    open.flatMap((pr): [string, OpenPullRequest][] =>
      pr.isCrossRepository ? [] : [[pr.headRefName, pr]]
    )
  );

  const children = new Map<string, OpenPullRequest[]>();

  for (const pr of open)
    children.set(pr.baseRefName, [...(children.get(pr.baseRefName) ?? []), pr]);

  for (const values of children.values())
    values.sort((a, b) => a.number - b.number);
  const start = byNumber.get(context.number);

  if (start === undefined) return [context];
  const down: OpenPullRequest[] = [];
  let current = start;

  while (byHead.has(current.baseRefName)) {
    const parent = byHead.get(current.baseRefName);

    if (parent === undefined) break;
    down.push(parent);
    current = parent;
  }

  const seen = new Set<PrNumber>([...down.map((pr) => pr.number), start.number]);

  const up: OpenPullRequest[] = [];

  const visit = (parent: OpenPullRequest): void => {
    if (parent.isCrossRepository) return;

    for (const child of children.get(parent.headRefName) ?? []) {
      if (seen.has(child.number)) continue;
      seen.add(child.number);
      up.push(child);
      visit(child);
    }
  };

  visit(start);

  return (
    nonEmpty(
      [...down.toReversed(), start, ...up].map((pr) => ({
        ...context,
        number: pr.number,
      }))
    ) ?? [context]
  );
}

export const discoverStack = Effect.fnUntraced(function* (
  reader: GitHubReader,
  context: PrContext
) {
  return orderStack(context, yield* reader.openPullRequests(context));
});
