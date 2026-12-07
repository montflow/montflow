import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import { conform } from '@montflow/cli/testing';
import { FallbackStore } from '../../../modules/index.js';
import { makeCommand } from '../index.js';

/**
 * A fixed relative workspace, so the `--dir` argument recorded in the snapshot
 * is the same on every machine and every run. Removed before and after the case.
 */
const WORKSPACE = 'node_modules/.tmp/mf-model-fallback-conformance';

const withWorkspace = <A, E, R>(use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.remove(WORKSPACE, { recursive: true, force: true });

    return yield* use(WORKSPACE).pipe(
      Effect.ensuring(
        fs
          .remove(WORKSPACE, { recursive: true, force: true })
          .pipe(Effect.ignore({ log: 'Warn', message: 'conformance workspace cleanup failed' })),
      ),
    );
  });

const seedStore = (root: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const target = yield* FallbackStore.file(root);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.writeFileString(target, text);
  });

Vitest.layer(NodeServices.layer)('mf model-fallback status conformance', (it) => {
  it.effect('conforms in every output mode', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;

        yield* seedStore(root, '{"version":1,"chain":["a/one","b/two"],"triggers":["auth"]}\n');

        const status = makeCommand()
          .subcommands.flatMap((group) => group.commands)
          .find((command) => command.name === 'status');

        if (status === undefined) return yield* Effect.die('status subcommand is missing');

        yield* Effect.promise(() =>
          conform({
            command: status,
            args: ['--dir', root],
            snapshot: path.join(import.meta.dirname, 'snapshots', 'status.conformance.json'),
            program: 'mf model-fallback',
          }),
        );
      }),
    ),
  );
});
