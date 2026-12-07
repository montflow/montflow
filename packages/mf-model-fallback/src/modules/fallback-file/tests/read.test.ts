import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import { FallbackConfig } from '../../fallback-config/index.js';
import { ModelChain } from '../../model-chain/index.js';
import { FallbackFile } from '../index.js';

/** Run one case against a throwaway workspace; the directory is removed when the test's scope closes. */
const withTempDir = <A, E, R>(use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-fallback-' });

    return yield* use(root);
  });

const writeConfig = (root: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.writeFileString(path.join(root, 'opencode.jsonc'), text);
  });

Vitest.layer(NodeServices.layer)('FallbackFile.read runtime', (it) => {
  it.effect('reports an idle, absent config when no file exists', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const current = yield* FallbackFile.read(root);

        Vitest.expect(current.present).toBe(false);
        Vitest.expect(current.path).toBe(path.join(root, 'opencode.jsonc'));
        Vitest.expect(current.path.endsWith('opencode.jsonc')).toBe(true);
        Vitest.expect(current.config).toStrictEqual(FallbackConfig.idle);
        Vitest.expect(current.config.chain).toStrictEqual([]);
      }),
    ),
  );

  it.effect('decodes the chain and triggers of an existing object entry', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* writeConfig(
          root,
          `{
  "plugins": [
    {
      "package": "@montflow/model-fallback",
      "options": {
        "chain": ["a/one", "b/two"],
        "triggers": ["auth", "quota"]
      }
    }
  ]
}
`,
        );

        const current = yield* FallbackFile.read(root);

        Vitest.expect(current.present).toBe(true);
        Vitest.expect(current.config.chain.map((ref) => ModelChain.label(ref))).toStrictEqual([
          'a/one',
          'b/two',
        ]);
        Vitest.expect(current.config.triggers).toStrictEqual(['auth', 'quota']);
      }),
    ),
  );

  it.effect('decodes a bare string entry as an idle config', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* writeConfig(root, '{ "plugins": ["@montflow/model-fallback"] }\n');

        const current = yield* FallbackFile.read(root);

        Vitest.expect(current.present).toBe(true);
        Vitest.expect(current.config).toStrictEqual(FallbackConfig.idle);
      }),
    ),
  );

  it.effect('stays idle when the file exists but has no matching entry', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* writeConfig(root, '{ "plugins": ["some-other-plugin"] }\n');

        const current = yield* FallbackFile.read(root);

        Vitest.expect(current.present).toBe(true);
        Vitest.expect(current.config).toStrictEqual(FallbackConfig.idle);
      }),
    ),
  );

  it.effect('fails with FileError on malformed JSONC', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* writeConfig(root, '{ "plugins": [ { "package": } ] }\n');

        const error = yield* FallbackFile.read(root).pipe(Effect.flip);

        Vitest.expect(error).toBeInstanceOf(FallbackFile.FileError);
        Vitest.expect(error.reason).toContain('is not valid JSONC');
      }),
    ),
  );
});
