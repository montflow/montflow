import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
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

const legacy = (): FallbackStore.Config => ({
  chain: ModelChain.parse(['b/two']),
  triggers: ['quota'],
});

Vitest.layer(NodeServices.layer)('FallbackStore.resolve runtime', (it) => {
  it.effect('prefers a valid store over legacy options', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedStore(root, '{"version":1,"chain":["a/one"],"triggers":["auth"]}\n');

        const snapshot = yield* FallbackStore.resolveWith(root, legacy());

        Vitest.expect(snapshot).toStrictEqual({
          path: yield* FallbackStore.file(root),
          present: true,
          source: 'store',
          config: { chain: ModelChain.parse(['a/one']), triggers: ['auth'] },
          issues: [],
          legacy: true,
        });
      }),
    ),
  );

  it.effect('reports legacy: false when a valid store stands alone', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedStore(root, '{"version":1,"chain":["a/one"],"triggers":["auth"]}\n');

        const snapshot = yield* FallbackStore.resolveWith(root, undefined);

        Vitest.expect(snapshot.source).toBe('store');
        Vitest.expect(snapshot.legacy).toBe(false);
      }),
    ),
  );

  it.effect('uses legacy options when no store exists', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const snapshot = yield* FallbackStore.resolveWith(root, legacy());

        Vitest.expect(snapshot).toStrictEqual({
          path: yield* FallbackStore.file(root),
          present: false,
          source: 'options',
          config: legacy(),
          issues: [],
          legacy: false,
        });
      }),
    ),
  );

  it.effect('reports source none when neither store nor options configure a chain', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const snapshot = yield* FallbackStore.resolveWith(root, undefined);

        Vitest.expect(snapshot).toStrictEqual({
          path: yield* FallbackStore.file(root),
          present: false,
          source: 'none',
          config: FallbackStore.idle,
          issues: [],
          legacy: false,
        });
      }),
    ),
  );

  it.effect('falls back to options when the store is invalid and carries its issues', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedStore(root, '{"chain":[]}\n');

        const snapshot = yield* FallbackStore.resolveWith(root, legacy());

        Vitest.expect(snapshot).toStrictEqual({
          path: yield* FallbackStore.file(root),
          present: true,
          source: 'options',
          config: legacy(),
          issues: [
            {
              field: 'chain',
              message: 'chain must not be empty; delete the file to disable',
              fix: 'run mf-model-fallback set --chain <provider/model>,...',
            },
          ],
          legacy: false,
        });
      }),
    ),
  );

  it.effect('reports source none with the store issues when there are no options', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedStore(root, '{"version":2,"chain":["a/one"]}\n');

        const snapshot = yield* FallbackStore.resolveWith(root, undefined);

        Vitest.expect(snapshot).toStrictEqual({
          path: yield* FallbackStore.file(root),
          present: true,
          source: 'none',
          config: FallbackStore.idle,
          issues: [
            {
              field: 'version',
              message: 'expected 1',
              fix: 'set version to 1 or delete the field',
            },
          ],
          legacy: false,
        });
      }),
    ),
  );

  it.effect('decodes host options through resolve', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const snapshot = yield* FallbackStore.resolve(root, {
          chain: ['b/two'],
          triggers: ['auth'],
        });

        Vitest.expect(snapshot).toStrictEqual({
          path: yield* FallbackStore.file(root),
          present: false,
          source: 'options',
          config: { chain: ModelChain.parse(['b/two']), triggers: ['auth'] },
          issues: [],
          legacy: false,
        });
      }),
    ),
  );

  it.effect('treats unusable options as no options', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const emptyChain = yield* FallbackStore.resolve(root, { chain: [] });
        const noChain = yield* FallbackStore.resolve(root, { triggers: ['auth'] });

        Vitest.expect(emptyChain.source).toBe('none');
        Vitest.expect(emptyChain.config).toStrictEqual(FallbackStore.idle);
        Vitest.expect(noChain.source).toBe('none');
        Vitest.expect(noChain.config).toStrictEqual(FallbackStore.idle);
      }),
    ),
  );

  it.effect('defaults the triggers of options that omit them', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const snapshot = yield* FallbackStore.resolve(root, { chain: ['b/two'] });

        Vitest.expect(snapshot.source).toBe('options');
        Vitest.expect(snapshot.config.triggers).toStrictEqual(FallbackTrigger.defaults);
      }),
    ),
  );

  it.effect('treats malformed JSON as an issue and still uses legacy options', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedStore(root, '{ "chain": [ }\n');

        const snapshot = yield* FallbackStore.resolveWith(root, legacy());

        Vitest.expect(snapshot).toStrictEqual({
          path: yield* FallbackStore.file(root),
          present: true,
          source: 'options',
          config: legacy(),
          issues: [
            {
              field: '$',
              message: 'file is not valid JSON',
              fix: 'fix the JSON by hand or delete the file',
            },
          ],
          legacy: false,
        });
      }),
    ),
  );

  it.effect('reports invalid legacy options as an options issue', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const snapshot = yield* FallbackStore.resolve(root, {
          chain: ['b/two'],
          triggers: ['qouta'],
        });

        Vitest.expect(snapshot.source).toBe('none');
        Vitest.expect(snapshot.config).toStrictEqual(FallbackStore.idle);
        Vitest.expect(snapshot.issues).toHaveLength(1);
        Vitest.expect(snapshot.issues[0]).toMatchObject({
          field: 'options',
          fix: 'fix the opencode.jsonc options by hand, then run mf-model-fallback migrate',
        });
        Vitest.expect(snapshot.issues[0]?.message).toContain("Unknown fallback trigger 'qouta'.");
      }),
    ),
  );

  it.effect('adds the options issue when the store is also invalid', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedStore(root, '{"chain":[]}\n');

        const snapshot = yield* FallbackStore.resolve(root, {
          chain: ['b/two'],
          triggers: ['qouta'],
        });

        Vitest.expect(snapshot.source).toBe('none');
        Vitest.expect(snapshot.issues.map((issue) => issue.field)).toStrictEqual([
          'chain',
          'options',
        ]);
      }),
    ),
  );

  it.effect('reports an unreadable store path as a $ issue instead of failing', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* fs.makeDirectory(yield* FallbackStore.file(root), { recursive: true });

        const snapshot = yield* FallbackStore.resolveWith(root, legacy());

        Vitest.expect(snapshot.present).toBe(true);
        Vitest.expect(snapshot.source).toBe('options');
        Vitest.expect(snapshot.config).toStrictEqual(legacy());
        Vitest.expect(snapshot.issues).toHaveLength(1);
        Vitest.expect(snapshot.issues[0]?.field).toBe('$');
        Vitest.expect(snapshot.issues[0]?.message).toContain('Could not read');
      }),
    ),
  );
});
