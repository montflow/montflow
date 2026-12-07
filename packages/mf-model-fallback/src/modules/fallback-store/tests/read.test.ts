import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import { ModelChain } from '../../model-chain/index.js';
import { FallbackStore } from '../index.js';

/** uid 0 reads a `chmod 000` file, so the permission case cannot fail as root. */
const isRoot = process.getuid?.() === 0;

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

Vitest.layer(NodeServices.layer)('FallbackStore.read runtime', (it) => {
  it.effect('reads a missing file as absent with no issues', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const document = yield* FallbackStore.read(root);

        Vitest.expect(document).toStrictEqual({
          present: false,
          config: FallbackStore.idle,
          issues: [],
        });
      }),
    ),
  );

  it.effect('reads and decodes an existing store', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedStore(
          root,
          '{"version":1,"chain":["a/one","b/two"],"triggers":["auth","quota"]}\n',
        );

        const document = yield* FallbackStore.read(root);

        Vitest.expect(document.present).toBe(true);
        Vitest.expect(document.issues).toStrictEqual([]);
        Vitest.expect(document.config).toStrictEqual({
          chain: ModelChain.parse(['a/one', 'b/two']),
          triggers: ['auth', 'quota'],
        });
      }),
    ),
  );

  it.effect('carries shape issues for an existing but invalid store', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedStore(root, '{"chain":[]}\n');

        const document = yield* FallbackStore.read(root);

        Vitest.expect(document.present).toBe(true);
        Vitest.expect(document.config).toStrictEqual(FallbackStore.idle);
        Vitest.expect(document.issues).toStrictEqual([
          {
            field: 'chain',
            message: 'chain must not be empty; delete the file to disable',
            fix: 'run mf model-fallback set --chain <provider/model>,...',
          },
        ]);
      }),
    ),
  );

  it.effect('reports an unreadable store as a $ issue instead of failing', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* fs.makeDirectory(yield* FallbackStore.file(root), { recursive: true });

        const document = yield* FallbackStore.read(root);

        Vitest.expect(document.present).toBe(true);
        Vitest.expect(document.config).toStrictEqual(FallbackStore.idle);
        Vitest.expect(document.issues).toHaveLength(1);
        Vitest.expect(document.issues[0]?.field).toBe('$');
        Vitest.expect(document.issues[0]?.message).toContain('Could not read');
      }),
    ),
  );

  it.effect('reports a directory at the store file path as present with a $ issue', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* seedStore(root, '{"version":1,"chain":["a/one"]}\n');
        const before = yield* FallbackStore.read(root);
        Vitest.expect(before.issues).toStrictEqual([]);
        const target = yield* FallbackStore.file(root);
        yield* fs.remove(target, { force: true });
        yield* fs.makeDirectory(target, { recursive: true });

        const document = yield* FallbackStore.read(root);

        Vitest.expect(document.present).toBe(true);
        Vitest.expect(document.config).toStrictEqual(FallbackStore.idle);
        Vitest.expect(document.issues).toHaveLength(1);
        Vitest.expect(document.issues[0]?.field).toBe('$');
        Vitest.expect(document.issues[0]?.message).toContain('Could not read');
      }),
    ),
  );

  it.effect.skipIf(isRoot)(
    'reports a permission-denied store as present with a $ issue (F27)',
    () =>
      withTempDir((root) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          yield* seedStore(root, '{"version":1,"chain":["a/one"],"triggers":["auth"]}\n');
          const directory = yield* FallbackStore.directory(root);
          yield* fs.chmod(directory, 0o000);

          const document = yield* FallbackStore.read(root).pipe(
            Effect.ensuring(fs.chmod(directory, 0o700).pipe(Effect.orDie)),
          );

          Vitest.expect(document.present).toBe(true);
          Vitest.expect(document.config).toStrictEqual(FallbackStore.idle);
          Vitest.expect(document.issues).toHaveLength(1);
          Vitest.expect(document.issues[0]?.field).toBe('$');
          Vitest.expect(document.issues[0]?.message).toContain('Could not read');
        }),
      ),
  );

  it.effect('reports malformed JSON as an issue instead of failing', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedStore(root, '{ "chain": [ }\n');

        const document = yield* FallbackStore.read(root);

        Vitest.expect(document).toStrictEqual({
          present: true,
          config: FallbackStore.idle,
          issues: [
            {
              field: '$',
              message: 'file is not valid JSON',
              fix: 'fix the JSON by hand or delete the file',
            },
          ],
        });
      }),
    ),
  );
});
