import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Schema, Stream } from 'effect';
import { ChildProcess } from 'effect/process';
import { FallbackStore } from '../../../modules/index.js';

/** Run one case against a throwaway workspace; the directory is removed when the test's scope closes. */
const withTempDir = <A, E, R>(use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-fallback-' });

    return yield* use(root);
  });

const seedStore = (root: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const target = yield* FallbackStore.file(root);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.writeFileString(target, text);
  });

/** Run the root `apps/cli` binary the way a user does: real argv, from this package's root. */
const runBinary = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const cwd = path.resolve(import.meta.dirname, '..', '..', '..', '..');
    const cli = path.resolve(cwd, '..', '..', 'apps', 'cli', 'src', 'main.ts');

    const handle = yield* ChildProcess.make('bun', ['run', cli, 'model-fallback', ...args], {
      cwd,
    });

    const [stdout, stderr, status] = yield* Effect.all(
      [
        handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
        handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
        handle.exitCode,
      ],
      { concurrency: 'unbounded' },
    );

    return {
      status,
      stdout,
      output: `${stdout}${stderr}`,
    };
  }).pipe(Effect.scoped);

Vitest.layer(NodeServices.layer)('mf model-fallback through the CLI status', (it) => {
  it.effect('prints the chain as provider/model rows in JSON', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedStore(root, '{"version":1,"chain":["a/one","b/two"],"triggers":["auth"]}\n');

        const result = yield* runBinary(['status', '--json', '--dir', root]);

        Vitest.expect(result.status).toBe(0);

        // The binary prints the entry rows as one JSON array; only model rows are read.
        const rows = Schema.decodeUnknownSync(
          Schema.fromJsonString(
            Schema.Array(Schema.Struct({ kind: Schema.String, name: Schema.String })),
          ),
        )(result.stdout);

        Vitest.expect(
          rows.filter((row) => row.kind === 'model').map((row) => row.name),
        ).toStrictEqual(['a/one', 'b/two']);
      }),
    ),
  );

  it.effect('status --check exits 1 without a chain and 0 once a store exists', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const unconfigured = yield* runBinary(['status', '--check', '--dir', root]);

        Vitest.expect(unconfigured.status).toBe(1);
        Vitest.expect(unconfigured.output).toContain('no chain configured');

        yield* seedStore(root, '{"version":1,"chain":["a/one"],"triggers":["auth"]}\n');

        const configured = yield* runBinary(['status', '--check', '--dir', root]);

        Vitest.expect(configured.status).toBe(0);
      }),
    ),
  );
});
