import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Schema } from 'effect';
import { FallbackTrigger } from '../../fallback-trigger/index.js';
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

/** The absolute spec a local checkout registers itself with, one level down from the workspace. */
const localPath = (root: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;

    return path.join(root, 'packages', 'model-fallback');
  });

Vitest.layer(NodeServices.layer)('FallbackFile.read runtime', (it) => {
  it.effect('decodes an entry registered by absolute local path', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const spec = yield* localPath(root);
        yield* writeConfig(
          root,
          `{
  "plugins": [
    {
      "package": ${Schema.encodeSync(Schema.fromJsonString(Schema.Json))(spec)},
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

        Vitest.expect(current.path).toBe(path.join(root, 'opencode.jsonc'));
        Vitest.expect(current.present).toBe(true);
        Vitest.expect(current.config.chain.map((ref) => ModelChain.label(ref))).toStrictEqual([
          'a/one',
          'b/two',
        ]);
        Vitest.expect(current.config.triggers).toStrictEqual(['auth', 'quota']);
      }),
    ),
  );

  it.effect('decodes an entry registered by the bare npm spec', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* writeConfig(
          root,
          `{
  "plugins": [
    {
      "package": "@montflow/model-fallback",
      "options": { "chain": ["a/one"], "triggers": ["timeout"] }
    }
  ]
}
`,
        );

        const current = yield* FallbackFile.read(root);

        Vitest.expect(current.present).toBe(true);
        Vitest.expect(current.config.chain.map((ref) => ModelChain.label(ref))).toStrictEqual([
          'a/one',
        ]);
        Vitest.expect(current.config.triggers).toStrictEqual(['timeout']);
      }),
    ),
  );

  it.effect('fails with a FileError when opencode.jsonc is not valid JSONC', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* writeConfig(root, '{ "plugins": [ }');

        const error = yield* FallbackFile.read(root).pipe(Effect.flip);

        Vitest.expect(error).toBeInstanceOf(FallbackFile.FileError);
        Vitest.expect(error.reason).toContain('not valid JSONC');
      }),
    ),
  );

  it.effect('ignores an entry registered by another owner scoped name', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* writeConfig(
          root,
          `{
  "plugins": [
    {
      "package": "@someone/model-fallback",
      "options": { "chain": ["a/one"], "triggers": ["timeout"] }
    }
  ]
}
`,
        );

        const current = yield* FallbackFile.read(root);

        Vitest.expect(current.present).toBe(true);
        Vitest.expect(current.config.chain).toStrictEqual([]);
        Vitest.expect(current.config.triggers).toStrictEqual(FallbackTrigger.defaults);
      }),
    ),
  );
});
