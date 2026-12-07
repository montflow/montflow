import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Ref } from 'effect';
import { FallbackStore, FallbackTrigger, ModelChain } from '../../../modules/index.js';
import { reload } from '../model-fallback.apps.module.js';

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

/** The `options` block the host parses from the legacy `opencode.jsonc` plugin entry. */
const legacyOptions = () => ({ chain: ['b/two'] });

/** A configuration already in force before the store is edited. */
const inForce = (): FallbackStore.Config => ({
  chain: ModelChain.parse(['a/one']),
  triggers: ['auth'],
});

Vitest.layer(NodeServices.layer)('server reload runtime', (it) => {
  it.effect('replaces the active chain when a valid store appears', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const current = yield* Ref.make<FallbackStore.Config>(FallbackStore.idle);
        yield* seedStore(root, '{"version":1,"chain":["a/one","b/two"],"triggers":["auth"]}\n');

        yield* reload(root, legacyOptions(), current);

        const active = yield* Ref.get(current);
        Vitest.expect(active).toStrictEqual({
          chain: ModelChain.parse(['a/one', 'b/two']),
          triggers: ['auth'],
        });
      }),
    ),
  );

  it.effect('keeps the chain in force when the store has a shape issue', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const current = yield* Ref.make<FallbackStore.Config>(inForce());

        yield* seedStore(root, '{"chain":"nope"}\n');
        yield* reload(root, legacyOptions(), current);
        Vitest.expect(yield* Ref.get(current)).toStrictEqual(inForce());

        yield* seedStore(root, '{"chain":["a/one"],"triggers":["nope"]}\n');
        yield* reload(root, legacyOptions(), current);
        Vitest.expect(yield* Ref.get(current)).toStrictEqual(inForce());
      }),
    ),
  );

  it.effect('keeps the chain in force when the store is malformed JSON', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const current = yield* Ref.make<FallbackStore.Config>(inForce());
        yield* seedStore(root, '{ "chain": [ }\n');

        yield* reload(root, legacyOptions(), current);

        Vitest.expect(yield* Ref.get(current)).toStrictEqual(inForce());
      }),
    ),
  );

  it.effect('falls back to the legacy options when the store is deleted', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const current = yield* Ref.make<FallbackStore.Config>(FallbackStore.idle);
        yield* seedStore(root, '{"version":1,"chain":["a/one"],"triggers":["auth"]}\n');
        yield* reload(root, legacyOptions(), current);
        Vitest.expect(yield* Ref.get(current)).toStrictEqual(inForce());

        yield* FallbackStore.remove(root);
        yield* reload(root, legacyOptions(), current);

        Vitest.expect(yield* Ref.get(current)).toStrictEqual({
          chain: ModelChain.parse(['b/two']),
          triggers: FallbackTrigger.defaults,
        });
      }),
    ),
  );

  it.effect('falls back to idle when the store is deleted and no options exist', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const current = yield* Ref.make<FallbackStore.Config>(FallbackStore.idle);
        yield* seedStore(root, '{"version":1,"chain":["a/one"],"triggers":["auth"]}\n');
        yield* reload(root, {}, current);
        Vitest.expect(yield* Ref.get(current)).toStrictEqual(inForce());

        yield* FallbackStore.remove(root);
        yield* reload(root, {}, current);

        Vitest.expect(yield* Ref.get(current)).toStrictEqual(FallbackStore.idle);
      }),
    ),
  );
});
