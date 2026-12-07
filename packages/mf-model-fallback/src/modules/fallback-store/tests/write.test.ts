import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Schema } from 'effect';
import { FallbackTrigger } from '../../fallback-trigger/index.js';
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

const readText = (root: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.readFileString(yield* FallbackStore.file(root));
  });

const exists = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false));
  });

Vitest.layer(NodeServices.layer)('FallbackStore.write runtime', (it) => {
  it.effect('creates the store file, and its parents, from nothing', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const target = yield* FallbackStore.file(root);

        const written = yield* FallbackStore.write(root, {
          chain: ModelChain.parse(['a/one', 'b/two']),
          triggers: ['auth'],
        });

        Vitest.expect(written).toStrictEqual({ path: target, changed: true });
        Vitest.expect(yield* exists(target)).toBe(true);
        Vitest.expect(
          Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(yield* readText(root)),
        ).toStrictEqual({
          version: 1,
          chain: ['a/one', 'b/two'],
          triggers: ['auth'],
        });
      }),
    ),
  );

  it.effect('writes the default triggers when they are passed through', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* FallbackStore.write(root, {
          chain: ModelChain.parse(['a/one']),
          triggers: FallbackTrigger.defaults,
        });

        const document = yield* FallbackStore.read(root);

        Vitest.expect(document.present).toBe(true);
        Vitest.expect(document.issues).toStrictEqual([]);
        Vitest.expect(document.config).toStrictEqual({
          chain: ModelChain.parse(['a/one']),
          triggers: FallbackTrigger.defaults,
        });
      }),
    ),
  );

  it.effect('preserves unknown top-level keys and reports the bytes moved', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedStore(
          root,
          '{"future":{"keep":true},"chain":["old/model"],"triggers":["quota"]}\n',
        );

        const written = yield* FallbackStore.write(root, {
          chain: ModelChain.parse(['a/one']),
          triggers: ['auth'],
        });

        Vitest.expect(written.changed).toBe(true);
        Vitest.expect(
          Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(yield* readText(root)),
        ).toStrictEqual({
          future: { keep: true },
          version: 1,
          chain: ['a/one'],
          triggers: ['auth'],
        });
      }),
    ),
  );

  it.effect('is idempotent: a repeat write reports changed: false and keeps the bytes', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const config: FallbackStore.Config = {
          chain: ModelChain.parse(['a/one', 'b/two']),
          triggers: ['auth'],
        };

        const first = yield* FallbackStore.write(root, config);
        const before = yield* readText(root);

        const second = yield* FallbackStore.write(root, config);

        Vitest.expect(first.changed).toBe(true);
        Vitest.expect(second).toStrictEqual({ path: first.path, changed: false });
        Vitest.expect(yield* readText(root)).toBe(before);
      }),
    ),
  );

  it.effect('writes an explicit empty triggers array', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* FallbackStore.write(root, {
          chain: ModelChain.parse(['a/one']),
          triggers: [],
        });

        const document = yield* FallbackStore.read(root);

        Vitest.expect(document.issues).toStrictEqual([]);
        Vitest.expect(document.config.triggers).toStrictEqual([]);
      }),
    ),
  );

  it.effect('refuses to overwrite a store that is not valid JSON', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedStore(root, '{ "chain": [ }\n');

        const error = yield* FallbackStore.write(root, {
          chain: ModelChain.parse(['a/one']),
          triggers: ['auth'],
        }).pipe(Effect.flip);

        Vitest.expect(error).toBeInstanceOf(FallbackStore.StoreError);
        Vitest.expect(error.reason).toContain('is not valid JSON; fix it before writing');
      }),
    ),
  );
});
