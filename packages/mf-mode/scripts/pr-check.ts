#!/usr/bin/env bun
/**
 * Check a PR body against the standard before publishing:
 *
 *   bun packages/mf-mode/scripts/pr-check.ts --title "<title>" [--human] < body.md
 *
 * Prints the report and exits 1 when the body has errors, 2 on bad flags.
 */
import { NodeServices } from '@effect/platform-node';
import { Data, Effect, Stdio, Stream } from 'effect';
import * as Pr from '../src/modules/pr/index.ts';

const USAGE = 'usage: bun scripts/pr-check.ts [--title <title>] [--human] < body.md';

/** A failure to report: the text to print and the exit code to use. */
class ScriptFailure extends Data.TaggedError('ScriptFailure')<{
  readonly message: string;
  readonly code: number;
}> {}

interface Flags {
  readonly title: string | undefined;
  readonly human: boolean;
}

/** Read `--title <title>` (or `--title=<title>`) and `--human`; reject anything else. */
const parseFlags = (argv: ReadonlyArray<string>): Effect.Effect<Flags, ScriptFailure> =>
  Effect.gen(function* () {
    let title: string | undefined;
    let human = false;

    for (let index = 0; index < argv.length; index += 1) {
      const arg = argv[index] ?? '';

      if (arg === '--human') {
        human = true;
      } else if (arg === '--title') {
        const value = argv[index + 1];

        if (value === undefined) {
          return yield* Effect.fail(
            new ScriptFailure({ message: `--title needs a value\n${USAGE}`, code: 2 }),
          );
        }

        title = value;
        index += 1;
      } else if (arg.startsWith('--title=')) {
        title = arg.slice('--title='.length);
      } else {
        return yield* Effect.fail(
          new ScriptFailure({ message: `unexpected argument ${arg}\n${USAGE}`, code: 2 }),
        );
      }
    }

    return { title, human };
  });

const main = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  const flags = yield* parseFlags(yield* stdio.args);
  const body = yield* Stream.mkString(Stream.decodeText(stdio.stdin));
  const report = Pr.check({ body, title: flags.title });

  console.log(Pr.render(report, { human: flags.human }));

  return report.errors > 0 ? 1 : 0;
});

const code = await main.pipe(
  Effect.catchTag('ScriptFailure', (failure) =>
    Effect.sync(() => {
      console.error(failure.message);

      return failure.code;
    }),
  ),
  Effect.provide(NodeServices.layer),
  Effect.runPromise,
);

process.exitCode = code;
