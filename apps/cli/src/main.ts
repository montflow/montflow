#!/usr/bin/env node
import { NodeServices } from '@effect/platform-node';
import { Cause, Effect } from 'effect';
import { CliError } from 'effect/cli';
import { PACKAGE_ROOT, dispatch } from './dispatch.ts';
import { runLocalCli } from './loader/local-cli.ts';

const reportFailure = (cause: unknown): void => {
  if (!CliError.isCliError(cause)) {
    process.stderr.write(`${cause instanceof Error ? cause.message : String(cause)}\n`);
  }

  process.exitCode = 1;
};

const args = process.argv.slice(2);

Effect.gen(function* () {
  const code = yield* runLocalCli(args, process.cwd(), PACKAGE_ROOT);

  if (code === undefined) yield* dispatch(args);
  else process.exitCode = code;
}).pipe(
  Effect.provide(NodeServices.layer),
  Effect.catchCause((cause) => Effect.sync(() => reportFailure(Cause.squash(cause)))),
  Effect.runPromise,
);
