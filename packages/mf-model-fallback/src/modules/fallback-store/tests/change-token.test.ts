import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem } from 'effect';
import { FallbackStore } from '../index.js';

/** Run one case against a throwaway workspace; the directory is removed when the test's scope closes. */
const withTempDir = <A, E, R>(use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-fallback-' });

    return yield* use(root);
  });

const writeStore = (root: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(yield* FallbackStore.directory(root), { recursive: true });
    yield* fs.writeFileString(yield* FallbackStore.file(root), text);
  });

Vitest.layer(NodeServices.layer)('FallbackStore.changeToken runtime', (it) => {
  it.effect('reports absent when the store does not exist', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        Vitest.expect(yield* FallbackStore.changeToken(root)).toBe('absent');
      }),
    ),
  );

  it.effect('changes when the store file appears', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const before = yield* FallbackStore.changeToken(root);
        yield* writeStore(root, '{"chain":["a/one"]}');
        Vitest.expect(yield* FallbackStore.changeToken(root)).not.toBe(before);
      }),
    ),
  );

  it.effect('changes when the store bytes change', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* writeStore(root, '{"chain":["a/one"]}');
        const before = yield* FallbackStore.changeToken(root);
        yield* writeStore(root, '{"chain":["a/one","b/two"]}');
        Vitest.expect(yield* FallbackStore.changeToken(root)).not.toBe(before);
      }),
    ),
  );

  it.effect('is stable when nothing changes', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* writeStore(root, '{"chain":["a/one"]}');
        const before = yield* FallbackStore.changeToken(root);
        Vitest.expect(yield* FallbackStore.changeToken(root)).toBe(before);
      }),
    ),
  );
});
