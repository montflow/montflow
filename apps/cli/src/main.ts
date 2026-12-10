#!/usr/bin/env node
import { NodeServices } from '@effect/platform-node';
import { Cause, Effect } from 'effect';
import { CliError } from 'effect/cli';
import { dispatch } from './dispatch.ts';

const reportFailure = (cause: unknown): void => {
  if (!CliError.isCliError(cause)) {
    process.stderr.write(`${cause instanceof Error ? cause.message : String(cause)}\n`);
  }

  process.exitCode = 1;
};

dispatch(process.argv.slice(2)).pipe(
  Effect.provide(NodeServices.layer),
  Effect.catchCause((cause) => Effect.sync(() => reportFailure(Cause.squash(cause)))),
  Effect.runPromise,
);
