import type { NodeServices } from '@effect/platform-node/NodeServices';
import { Effect, FileSystem, Path, Predicate } from 'effect';
import type { Command } from 'effect/cli';
import { resolveDomainPackage } from '../loader/lazy-load.ts';
import { type CommandFailure, runCli } from '../modules/index.ts';
import { defaultCommandRunner } from '../packages/engines.ts';
import { DOMAIN_BY_ID } from '../registry/domains.ts';
import { readText, Step } from './plan.ts';

type DomainPackage = {
  readonly Cli: {
    readonly makeCommand: () => Command.Command<
      string,
      unknown,
      unknown,
      CommandFailure,
      NodeServices
    >;
  };
};

export const runStep = (step: Step, dir: string, version: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    return yield* Step.$match(step, {
      install: (operation) =>
        Effect.gen(function* () {
          const outcome = yield* defaultCommandRunner(operation.invocation);

          if (outcome.exitCode !== 0) {
            return yield* Effect.fail(
              outcome.stderr.trim() ||
                outcome.stdout.trim() ||
                `Package manager exited with code ${outcome.exitCode}.`,
            );
          }

          return;
        }),
      run: (operation) =>
        Effect.gen(function* () {
          const spec = DOMAIN_BY_ID.get(operation.domain);

          if (spec === undefined) return yield* Effect.fail(`Unknown domain ${operation.domain}.`);

          const pkg = yield* resolveDomainPackage<DomainPackage>(spec.packageName, dir).pipe(
            Effect.mapError((error) => error.message),
          );

          const args =
            operation.args[0] === 'sync' && operation.domain === 'skills'
              ? operation.args
              : [...operation.args, '--dir', dir];

          const outcome = yield* runCli(pkg.Cli.makeCommand(), args, {
            version,
            program: `mf ${operation.domain}`,
          });

          if (outcome.exitCode !== 0) {
            return yield* Effect.fail(
              [outcome.stderr.trim(), outcome.stdout.trim()].filter(Boolean).join('\n'),
            );
          }

          return;
        }),
      mkdir: ({ file }) => fs.makeDirectory(path.resolve(dir, file), { recursive: true }),
      warn: () => Effect.void,
      link: (operation) =>
        Effect.gen(function* () {
          const file = path.resolve(dir, operation.file);
          yield* fs.makeDirectory(path.dirname(file), { recursive: true });
          yield* fs.symlink(operation.to, file);
          const actual = yield* fs.readLink(file);

          if (actual !== operation.to)
            return yield* Effect.fail(`Expected ${file} to point to ${operation.to}.`);

          return;
        }),
      write: (operation) =>
        Effect.gen(function* () {
          const file = path.resolve(dir, operation.file);
          const before = yield* readText(file);

          if (before === operation.text) return;

          if (before !== operation.before)
            return yield* Effect.fail(
              `${operation.file} changed after planning. Rerun setup to read the new contents.`,
            );
          const directory = path.dirname(file);
          yield* fs.makeDirectory(directory, { recursive: true });
          const temporary = yield* fs.makeTempFileScoped({ directory, prefix: '.mf-setup-' });
          yield* fs.writeFileString(temporary, operation.text);
          yield* fs.rename(temporary, file);
        }),
    });
  }).pipe(
    Effect.scoped,
    Effect.mapError((error) => (Predicate.isString(error) ? error : error.message)),
  );
