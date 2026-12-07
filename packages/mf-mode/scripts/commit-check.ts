#!/usr/bin/env bun
/**
 * Reject `Co-authored-by:` trailers in commit messages:
 *
 *   bun packages/mf-mode/scripts/commit-check.ts <message-file>      # commit-msg hook
 *   bun packages/mf-mode/scripts/commit-check.ts --range <base>..<head>  # CI
 *
 * Prints each offending line and the fix to stderr. Exits 1 on findings, 0
 * when clean, 2 on bad usage or a git failure. There is no opt-out.
 */
import { NodeServices } from '@effect/platform-node';
import { Data, Effect, FileSystem, Stdio, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import * as Commit from '../src/modules/commit/index.ts';

const USAGE =
  'usage: bun scripts/commit-check.ts <message-file>\n       bun scripts/commit-check.ts --range <base>..<head>';

const RULE = 'montflow takes no Co-authored-by trailers, and there is no opt-out.';

/** A failure to report: the text to print and the exit code to use. */
class ScriptFailure extends Data.TaggedError('ScriptFailure')<{
  readonly message: string;
  readonly code: number;
}> {}

const usage = (message: string): ScriptFailure =>
  new ScriptFailure({ message: `${message}\n${USAGE}`, code: 2 });

interface Args {
  readonly range: string | undefined;
  readonly file: string | undefined;
}

/** Read `--range <spec>` (or `--range=<spec>`) and at most one positional message file. */
const parseArgs = (argv: ReadonlyArray<string>): Effect.Effect<Args, ScriptFailure> =>
  Effect.gen(function* () {
    let range: string | undefined;
    const positionals: Array<string> = [];

    for (let index = 0; index < argv.length; index += 1) {
      const arg = argv[index] ?? '';

      if (arg === '--range') {
        const value = argv[index + 1];

        if (value === undefined) return yield* Effect.fail(usage('--range needs a value'));
        range = value;
        index += 1;
      } else if (arg.startsWith('--range=')) {
        range = arg.slice('--range='.length);
      } else if (arg.startsWith('--')) {
        return yield* Effect.fail(usage(`unknown option ${arg}`));
      } else {
        positionals.push(arg);
      }
    }

    const file = positionals[0];

    if ((range === undefined) === (file === undefined) || positionals.length > 1) {
      return yield* Effect.fail(usage('give exactly one message file or one --range'));
    }

    return { range, file };
  });

/** Hook mode: the one message file git passed to commit-msg. */
const checkFile = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    const message = yield* fs
      .readFileString(path)
      .pipe(Effect.mapError((error) => usage(error.message)));

    const findings = Commit.coAuthorLines(message);

    if (findings.length === 0) return 0;

    console.error(Commit.render(path, findings));
    console.error(
      `\n${RULE} Delete the line above and commit again; git kept your message in ${path}, so \`git commit -e -F ${path}\` reopens it.`,
    );

    return 1;
  });

/** CI mode: every commit in `<base>..<head>`, merge commits included. */
const checkRange = (spec: string) =>
  Effect.gen(function* () {
    const [base, head] = spec.split('..');

    if (base === undefined || base === '' || base.startsWith('-') || head === undefined || head === '') {
      return yield* Effect.fail(usage(`--range must be <base>..<head>, got "${spec}"`));
    }

    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const handle = yield* spawner.spawn(
      // -z separates commits with NUL and %x00 splits sha from message; a commit
      // message cannot hold NUL, so the fields split safely.
      ChildProcess.make('git', ['log', '-z', '--format=%h%x00%B', spec, '--']),
    );

    const [stdout, stderr, status] = yield* Effect.all(
      [
        Stream.mkString(Stream.decodeText(handle.stdout)),
        Stream.mkString(Stream.decodeText(handle.stderr)),
        handle.exitCode,
      ],
      { concurrency: 'unbounded' },
    );

    if (status !== 0) {
      return yield* Effect.fail(
        new ScriptFailure({ message: `git log ${spec} failed: ${stderr.trim()}`, code: 2 }),
      );
    }

    const fields = stdout.split('\0');
    let offenders = 0;

    for (let index = 0; index + 1 < fields.length; index += 2) {
      const sha = fields[index] ?? '';
      const findings = Commit.coAuthorLines(fields[index + 1] ?? '');

      if (findings.length === 0) continue;
      offenders += 1;
      console.error(Commit.render(sha, findings));
    }

    if (offenders === 0) return 0;

    console.error(
      `\n${RULE} Reword each commit above with \`git rebase -i ${base}\` (mark it reword, delete the line), then force-push the PR branch with \`git push --force-with-lease\`.`,
    );

    return 1;
  }).pipe(Effect.scoped);

const main = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  const args = yield* parseArgs(yield* stdio.args);

  if (args.range !== undefined) return yield* checkRange(args.range);

  return yield* checkFile(args.file ?? '');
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
