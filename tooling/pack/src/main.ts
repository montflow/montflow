import { NodeServices } from '@effect/platform-node';
import { Data, Effect, FileSystem, Path } from 'effect';
import { packPlugin } from './modules/pack/index.js';
import { pluginPackages, readWorkspace } from './modules/workspace/index.js';

/** A pack run that could not produce its artifacts. */
class PackFailed extends Data.TaggedError('PackFailed')<{ readonly reason: string }> {}

/** The message of a failure, whatever its channel. */
const reasonOf = (error: Error): string => (error instanceof Error ? error.message : String(error));

/** Emit the published-shape artifacts a Git subpath install reads. */
const pack = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.resolve(import.meta.dir, '../../..');
  const workspace = yield* readWorkspace(root);
  const outRoot = path.join(root, 'dist', 'pack');
  yield* fs.makeDirectory(outRoot, { recursive: true });

  const artifacts = yield* Effect.forEach(
    pluginPackages(workspace),
    (entry) => packPlugin(workspace, entry, outRoot),
    { concurrency: 'unbounded' },
  );

  for (const artifact of artifacts) {
    process.stdout.write(
      `${artifact.package.manifest.name}\n` +
        `  local: ${path.join(root, artifact.package.dir)}\n` +
        `  artifact: ${artifact.dir}\n`,
    );
  }

  process.stdout.write(
    'Commit dist/pack/** on a release ref, then install with ' +
      'git+https://github.com/montflow/montflow.git#<sha>::path:dist/pack/<name>\n',
  );

  return true;
}).pipe(
  Effect.mapError((error) => new PackFailed({ reason: reasonOf(error) })),
  Effect.catchTag('PackFailed', ({ reason }) =>
    Effect.sync(() => {
      process.stderr.write(`pack: ${reason}\n`);

      return false;
    }),
  ),
  Effect.provide(NodeServices.layer),
);

const command = process.argv[2] ?? 'pack';

const run = async (): Promise<boolean> => {
  if (command === 'pack') return pack.pipe(Effect.runPromise);
  process.stderr.write(`pack: unknown command ${command} (pack)\n`);

  return false;
};

process.exitCode = (await run()) ? 0 : 1;
