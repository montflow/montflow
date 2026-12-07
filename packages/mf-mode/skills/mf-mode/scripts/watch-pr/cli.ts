import { Clock, DateTime, Duration, Effect, Schema, Stdio, Stream } from "effect";
import { NodeServices } from "@effect/platform-node";
import {
  Command,
  CommanderError,
  InvalidArgumentError,
  Option,
} from "commander";
import {
  GitHubReaderLive,
  GitHubReaderService,
  discoverStack,
  resolveContext,
} from "./github.ts";
import {
  runQueued,
  runSimple,
  statusQueryVerdict,
  verdictFactory,
  type WatchClock,
} from "./policy.ts";
import { renderJson, renderPretty } from "./render.ts";
import {
  PrNumber,
  WatcherQueryError,
  nonEmpty,
  type NonEmpty,
  type PrContext,
  type WatcherVerdict,
} from "./types.ts";
import type * as T from "./types.ts";

export interface CliOptions {
  readonly owner: string | null;
  readonly repo: string | null;
  readonly pr: T.PrNumber | null;
  readonly mode: T.WatchMode;
  readonly stackPrs: readonly T.PrNumber[];
  readonly statusOnly: boolean;
  readonly pretty: boolean;
  readonly polling: T.PollingOptions;
}

function positiveNumber(value: string): number {
  const parsed = Number(value);

  if (!Number.isFinite(parsed) || parsed <= 0)
    throw new InvalidArgumentError("must be greater than zero");

  return parsed;
}

function nonNegativeNumber(value: string): number {
  const parsed = Number(value);

  if (!Number.isFinite(parsed) || parsed < 0)
    throw new InvalidArgumentError("must be zero or greater");

  return parsed;
}

function positiveInteger(value: string): number {
  const parsed = Number(value);

  if (!Number.isInteger(parsed) || parsed <= 0)
    throw new InvalidArgumentError("must be a positive integer");

  return parsed;
}

function prNumber(value: string): T.PrNumber {
  const parsed = Number(value.replace(/^#/, ""));

  if (!Schema.is(PrNumber)(parsed))
    throw new InvalidArgumentError("must be a positive integer");

  return parsed;
}

function stackPrList(value: string): NonEmpty<T.PrNumber> {
  const numbers = value.split(",").map((part) => prNumber(part.trim()));

  if (new Set(numbers).size !== numbers.length)
    throw new InvalidArgumentError("contains a duplicate PR");
  const parsed = nonEmpty(numbers);

  if (parsed === null) throw new InvalidArgumentError("cannot be empty");

  return parsed;
}

interface RawOptions {
  readonly owner?: string;
  readonly repo?: string;
  readonly pr?: T.PrNumber;
  readonly stack: boolean;
  readonly queuedStack: boolean;
  readonly stackPrs?: NonEmpty<T.PrNumber>;
  readonly interval: number;
  readonly sweepInterval: number;
  readonly timeout: number;
  readonly maxQueryErrors: number;
  readonly statusOnly: boolean;
  readonly allowDraft: boolean;
  readonly pretty: boolean;
}

/** Sync text sinks for commander's help and usage output. */
export interface CliWriters {
  readonly stdout: (value: string) => void;
  readonly stderr: (value: string) => void;
}

export function parseArgs(
  argv: readonly string[],
  io: CliWriters
): CliOptions {
  const program = new Command("watch-pr")
    .description(
      "Watch one pull request, a connected stack, or an immutable queued stack.\nJSON (NDJSON while polling) is the default; --pretty renders human text."
    )
    .configureOutput({ writeOut: io.stdout, writeErr: io.stderr })
    .exitOverride()
    .option("--owner <owner>", "GitHub repository owner")
    .option("--repo <repo>", "GitHub repository name")
    .option("--pr <number>", "pull request number", prNumber)
    .addOption(
      new Option("--stack", "watch the connected open stack")
        .default(false)
        .conflicts("queuedStack")
    )
    .option(
      "--queued-stack",
      "watch the captured stack until all PRs merge",
      false
    )
    .option(
      "--stack-prs <n,...>",
      "frozen bottom-to-top queue (queued mode only)",
      stackPrList
    )
    .option("--interval <seconds>", "poll interval", positiveNumber, 60)
    .option(
      "--sweep-interval <seconds>",
      "whole-stack sweep interval",
      positiveNumber,
      300
    )
    .option(
      "--timeout <seconds>",
      "deadline; 0 disables it",
      nonNegativeNumber,
      0
    )
    .option(
      "--max-query-errors <count>",
      "consecutive query-error budget",
      positiveInteger,
      5
    )
    .option("--status-only", "print one status table and exit 0", false)
    .option("--allow-draft", "do not treat a draft as a merge gate", false)
    .option("--pretty", "render human text instead of JSON", false);

  program.parse(argv, { from: "user" });
  const raw = program.opts<RawOptions>();

  if (raw.stackPrs !== undefined && !raw.queuedStack)
    program.error("error: --stack-prs requires --queued-stack");

  return {
    owner: raw.owner ?? null,
    repo: raw.repo ?? null,
    pr: raw.pr ?? null,
    mode: raw.queuedStack ? "queued-stack" : raw.stack ? "stack" : "single",
    stackPrs: raw.stackPrs ?? [],
    statusOnly: raw.statusOnly,
    pretty: raw.pretty,
    polling: {
      interval: raw.interval,
      sweepInterval: raw.sweepInterval,
      timeout: raw.timeout,
      maxQueryErrors: raw.maxQueryErrors,
      allowDraft: raw.allowDraft,
    },
  };
}

class ArgsExit extends Schema.TaggedError<ArgsExit>()("ArgsExit", {
  exitCode: Schema.Number,
}) {}

const parseArgsEffect = (argv: readonly string[], io: CliWriters) =>
  Effect.try({
    try: () => parseArgs(argv, io),
    catch: (error) => {
      if (error instanceof CommanderError)
        return new ArgsExit({ exitCode: error.exitCode === 0 ? 0 : 64 });

      throw error;
    },
  });

/** Wall-clock seam built on the Effect `Clock` so tests can drive time. */
export const liveClock: WatchClock = {
  now: Clock.currentTimeMillis.pipe(Effect.map((millis) => millis / 1_000)),
  observedAt: DateTime.now.pipe(Effect.map(DateTime.formatIso)),
  sleep: (seconds) => Effect.sleep(Duration.millis(seconds * 1_000)),
};

/**
 * Runs the watcher. Requires `GitHubReaderService` and `Stdio`; the entry
 * point provides them (see `runCli`).
 */
export const main = Effect.fn("WatchPr.main")(function* (
  argv: readonly string[]
) {
  const stdio = yield* Stdio.Stdio;

  const writeStdout = (text: string) =>
    Stream.run(Stream.make(text), stdio.stdout());

  const writeStderr = (text: string) =>
    Stream.run(Stream.make(text), stdio.stderr());

  const out: string[] = [];
  const err: string[] = [];

  const io: CliWriters = {
    stdout: (value) => {
      out.push(value);
    },
    stderr: (value) => {
      err.push(value);
    },
  };

  const flush = Effect.gen(function* () {
    for (const value of out) yield* writeStdout(value);

    for (const value of err) yield* writeStderr(value);
  });

  const parsed = yield* parseArgsEffect(argv, io).pipe(
    Effect.catchTag("ArgsExit", (exit) => Effect.succeed(exit))
  );

  if (parsed instanceof ArgsExit) {
    yield* flush;

    return parsed.exitCode;
  }

  const options = parsed;
  const reader = yield* GitHubReaderService;
  const render = options.pretty ? renderPretty : renderJson;

  const emit = (verdict: T.ProgressVerdict) => writeStdout(render(verdict));

  const contexts = yield* Effect.gen(function* () {
    const seed = yield* resolveContext({
      reader,
      owner: options.owner,
      repo: options.repo,
      pr: options.pr ?? options.stackPrs[0] ?? null,
    });

    return (
      nonEmpty(options.stackPrs.map((number) => ({ ...seed, number }))) ??
      (options.mode === "single"
        ? ([seed] satisfies NonEmpty<PrContext>)
        : yield* discoverStack(reader, seed))
    );
  }).pipe(
    Effect.catchTag("WatcherQueryError", (error) => Effect.succeed(error))
  );

  if (contexts instanceof WatcherQueryError) {
    const verdict = yield* statusQueryVerdict(
      verdictFactory(liveClock, options.mode),
      1,
      contexts.failure
    );

    yield* writeStdout(render(verdict));

    return verdict.exitCode;
  }

  const dependencies = { reader, clock: liveClock, emit };

  const verdict: WatcherVerdict =
    options.mode === "queued-stack" && !options.statusOnly
      ? yield* runQueued({ dependencies, contexts, options: options.polling })
      : yield* runSimple({
          dependencies,
          contexts,
          mode: options.mode,
          statusOnly: options.statusOnly,
          options: options.polling,
        });

  yield* writeStdout(render(verdict));

  return verdict.exitCode;
});

/** Entry point: provides the Node platform and the live GitHub reader. */
export const runCli = (argv: readonly string[]): Promise<number> =>
  main(argv).pipe(
    Effect.provide(GitHubReaderLive),
    Effect.provide(NodeServices.layer),
    Effect.runPromise
  );
