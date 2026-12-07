import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import { FallbackStore, FallbackTrigger, ModelChain } from '../../../modules/index.js';
import { show } from '../index.js';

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

const labels = (chain: ReadonlyArray<ModelChain.Ref>): ReadonlyArray<string> =>
  chain.map((ref) => ModelChain.label(ref));

Vitest.layer(NodeServices.layer)('Engines.show runtime', (it) => {
  it.effect('reports source none and an idle chain on an empty directory', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const result = yield* show({ cwd: root });

        Vitest.expect(result).toStrictEqual({
          path: yield* FallbackStore.file(root),
          present: false,
          source: 'none',
          chain: [],
          triggers: FallbackTrigger.defaults,
          issues: [],
          legacy: false,
        });
      }),
    ),
  );

  it.effect('reports the store chain and triggers with source store', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedStore(
          root,
          '{"version":1,"chain":["a/one","b/two"],"triggers":["auth","quota"]}\n',
        );

        const result = yield* show({ cwd: root });

        Vitest.expect(result.present).toBe(true);
        Vitest.expect(result.path).toBe(yield* FallbackStore.file(root));
        Vitest.expect(result.source).toBe('store');
        Vitest.expect(labels(result.chain)).toStrictEqual(['a/one', 'b/two']);
        Vitest.expect(result.triggers).toStrictEqual(['auth', 'quota']);
        Vitest.expect(result.issues).toStrictEqual([]);
      }),
    ),
  );

  it.effect('reports legacy opencode.jsonc options with source options', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedOptions(root, '{"chain":["b/two"]}');

        const result = yield* show({ cwd: root });

        Vitest.expect(result.present).toBe(false);
        Vitest.expect(result.source).toBe('options');
        Vitest.expect(labels(result.chain)).toStrictEqual(['b/two']);
        Vitest.expect(result.triggers).toStrictEqual(FallbackTrigger.defaults);
        Vitest.expect(result.issues).toStrictEqual([]);
      }),
    ),
  );

  it.effect('prefers a valid store over legacy options', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedStore(root, '{"version":1,"chain":["a/one"],"triggers":["auth"]}\n');
        yield* seedOptions(root, '{"chain":["b/two"]}');

        const result = yield* show({ cwd: root });

        Vitest.expect(result.source).toBe('store');
        Vitest.expect(labels(result.chain)).toStrictEqual(['a/one']);
        Vitest.expect(result.legacy).toBe(true);
      }),
    ),
  );

  it.effect('reports store issues while falling back to legacy options', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedStore(root, '{"chain":[]}\n');
        yield* seedOptions(root, '{"chain":["b/two"]}');

        const result = yield* show({ cwd: root });

        Vitest.expect(result.source).toBe('options');
        Vitest.expect(labels(result.chain)).toStrictEqual(['b/two']);
        Vitest.expect(result.legacy).toBe(false);
        Vitest.expect(result.issues).toStrictEqual([
          {
            field: 'chain',
            message: 'chain must not be empty; delete the file to disable',
            fix: 'run mf-model-fallback set --chain <provider/model>,...',
          },
        ]);
      }),
    ),
  );

  it.effect('reports store issues with source none when there are no options', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedStore(root, '{"chain":["a/one"],"triggers":["nope"]}\n');

        const result = yield* show({ cwd: root });

        Vitest.expect(result.source).toBe('none');
        Vitest.expect(result.legacy).toBe(false);
        Vitest.expect(labels(result.chain)).toStrictEqual([]);
        Vitest.expect(result.issues).toStrictEqual([
          {
            field: 'triggers[0]',
            message: "unknown trigger 'nope'",
            fix: `use one of ${FallbackTrigger.all.join(', ')}`,
          },
        ]);
      }),
    ),
  );
});
