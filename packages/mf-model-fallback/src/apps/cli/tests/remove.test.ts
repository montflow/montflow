import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Schema } from 'effect';
import { FallbackStore } from '../../../modules/index.js';
import { remove } from '../index.js';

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

/** Write the legacy plugin options entry the host used to read. */
const seedOptions = (root: string, options: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.writeFileString(
      path.join(root, 'opencode.jsonc'),
      `{"plugins":[{"package":"@montflow/model-fallback","options":${options}}]}\n`,
    );
  });

const exists = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false));
  });

const readJson = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(file);

    return Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(text);
  });

Vitest.layer(NodeServices.layer)('Engines.remove runtime', (it) => {
  it.effect('deletes the store and clears the legacy options', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        yield* seedStore(root, '{"version":1,"chain":["a/one"],"triggers":["auth"]}\n');
        yield* seedOptions(root, '{"chain":["b/two"]}');

        const result = yield* remove({ cwd: root });

        Vitest.expect(result).toStrictEqual({
          path: yield* FallbackStore.file(root),
          changed: true,
          cleared: true,
        });
        Vitest.expect(yield* exists(yield* FallbackStore.file(root))).toBe(false);
        Vitest.expect(yield* readJson(path.join(root, 'opencode.jsonc'))).toStrictEqual({
          plugins: [{ package: '@montflow/model-fallback' }],
        });
      }),
    ),
  );

  it.effect('removes the store and warns when the legacy options cannot be cleared', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        yield* seedStore(root, '{"version":1,"chain":["a/one"],"triggers":["auth"]}\n');
        yield* fs.writeFileString(path.join(root, 'opencode.jsonc'), '{ "plugins": [ }');

        const result = yield* remove({ cwd: root });

        Vitest.expect(result.changed).toBe(true);
        Vitest.expect(result.cleared).toBe(false);
        Vitest.expect(result.warning).toContain('not valid JSONC');
        Vitest.expect(yield* exists(yield* FallbackStore.file(root))).toBe(false);
      }),
    ),
  );
});
