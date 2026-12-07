import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Schema } from 'effect';
import { FallbackStore, FallbackTrigger, ModelChain } from '../../../modules/index.js';
import { migrate } from '../index.js';

/** Run one case against a throwaway workspace; the directory is removed when the test's scope closes. */
const withTempDir = <A, E, R>(use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-fallback-' });

    return yield* use(root);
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

/** Write a raw opencode.jsonc body, for the cases that need a non-plugin or invalid file. */
const seedRaw = (root: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* fs.writeFileString(path.join(root, 'opencode.jsonc'), text);
  });

const exists = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false));
  });

const readText = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.readFileString(file);
  });

const readJson = (file: string) =>
  readText(file).pipe(
    Effect.map((text) => Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(text)),
  );

const labels = (chain: ReadonlyArray<ModelChain.Ref>): ReadonlyArray<string> =>
  chain.map((ref) => ModelChain.label(ref));

Vitest.layer(NodeServices.layer)('Engines.migrate runtime', (it) => {
  it.effect('fails with nothing to migrate on an empty workspace', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const error = yield* migrate({ cwd: root }).pipe(Effect.flip);

        Vitest.expect(error).toBe(
          'Nothing to migrate: no chain in opencode.jsonc options. Write one with `set`.',
        );
        Vitest.expect(yield* exists(yield* FallbackStore.file(root))).toBe(false);
      }),
    ),
  );

  it.effect('fails when opencode.jsonc is not valid JSONC', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedRaw(root, '{ "plugins": [ }');

        const error = yield* migrate({ cwd: root }).pipe(Effect.flip);

        Vitest.expect(error).toContain('not valid JSONC');
        Vitest.expect(yield* exists(yield* FallbackStore.file(root))).toBe(false);
      }),
    ),
  );

  it.effect('fails when opencode.jsonc has no options for this plugin', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedRaw(root, '{"plugins":["other-plugin"]}\n');

        const error = yield* migrate({ cwd: root }).pipe(Effect.flip);

        Vitest.expect(error).toContain('Nothing to migrate');
        Vitest.expect(yield* exists(yield* FallbackStore.file(root))).toBe(false);
      }),
    ),
  );

  it.effect('writes the store from legacy options and clears them from opencode.jsonc', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        yield* seedOptions(root, '{"chain":["a/one","b/two"],"triggers":["auth"]}');

        const result = yield* migrate({ cwd: root });

        Vitest.expect(result).toStrictEqual({
          path: yield* FallbackStore.file(root),
          changed: true,
          chain: ModelChain.parse(['a/one', 'b/two']),
          triggers: ['auth'],
          cleared: true,
        });
        Vitest.expect(yield* readJson(yield* FallbackStore.file(root))).toStrictEqual({
          version: 1,
          chain: ['a/one', 'b/two'],
          triggers: ['auth'],
        });
        Vitest.expect(yield* readJson(path.join(root, 'opencode.jsonc'))).toStrictEqual({
          plugins: [{ package: '@montflow/model-fallback' }],
        });
      }),
    ),
  );

  it.effect('migrates options that omit triggers with the default triggers', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* seedOptions(root, '{"chain":["a/one"]}');

        const result = yield* migrate({ cwd: root });

        Vitest.expect(labels(result.chain)).toStrictEqual(['a/one']);
        Vitest.expect(result.triggers).toStrictEqual(FallbackTrigger.defaults);
        Vitest.expect((yield* FallbackStore.read(root)).config.triggers).toStrictEqual(
          FallbackTrigger.defaults,
        );
      }),
    ),
  );

  it.effect('refuses when a valid store already exists, leaving both files unchanged', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        yield* seedOptions(root, '{"chain":["b/two"]}');
        yield* FallbackStore.write(root, {
          chain: ModelChain.parse(['a/one']),
          triggers: ['auth'],
        });
        const storeBefore = yield* readText(yield* FallbackStore.file(root));

        const optionsBefore = yield* readText(path.join(root, 'opencode.jsonc'));

        const error = yield* migrate({ cwd: root }).pipe(Effect.flip);

        Vitest.expect(error).toContain('already valid');
        Vitest.expect(yield* readText(yield* FallbackStore.file(root))).toBe(storeBefore);
        Vitest.expect(yield* readText(path.join(root, 'opencode.jsonc'))).toBe(optionsBefore);
      }),
    ),
  );
});
