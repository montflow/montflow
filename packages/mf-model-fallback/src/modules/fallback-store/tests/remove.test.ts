import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import { ModelChain } from '../../model-chain/index.js';
import { FallbackStore } from '../index.js';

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

const exists = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false));
  });

Vitest.layer(NodeServices.layer)('FallbackStore.remove runtime', (it) => {
  it.effect('deletes an existing store file', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* FallbackStore.write(root, {
          chain: ModelChain.parse(['a/one']),
          triggers: ['auth'],
        });

        const removed = yield* FallbackStore.remove(root);

        Vitest.expect(removed).toStrictEqual({ changed: true });
        Vitest.expect(yield* exists(yield* FallbackStore.file(root))).toBe(false);
      }),
    ),
  );

  it.effect('reports changed: false when the store is absent', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const removed = yield* FallbackStore.remove(root);

        Vitest.expect(removed).toStrictEqual({ changed: false });
        Vitest.expect(yield* exists(yield* FallbackStore.file(root))).toBe(false);
      }),
    ),
  );

  it.effect('leaves opencode.jsonc untouched', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const config = path.join(root, 'opencode.jsonc');
        yield* fs.writeFileString(
          config,
          '{"plugins":[{"package":"@montflow/model-fallback","options":{"chain":["a/one"]}}]}\n',
        );
        const before = yield* fs.readFileString(config);
        yield* seedStore(root, '{"version":1,"chain":["a/one"],"triggers":["auth"]}\n');

        yield* FallbackStore.remove(root);

        Vitest.expect(yield* fs.readFileString(config)).toBe(before);
      }),
    ),
  );
});
