#!/usr/bin/env bun
import { NodeServices } from '@effect/platform-node';
import { Effect } from 'effect';
import { CliError } from 'effect/cli';
import { dispatch } from './dispatch.ts';

dispatch(process.argv.slice(2))
  .pipe(Effect.provide(NodeServices.layer), Effect.runPromise)
  .catch((cause) => {
    if (!CliError.isCliError(cause)) {
      process.stderr.write(`${cause instanceof Error ? cause.message : String(cause)}\n`);
    }
    process.exitCode = 1;
  });
