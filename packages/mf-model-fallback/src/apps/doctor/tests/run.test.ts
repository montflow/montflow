import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import { PROMPT_NAMES, installedPrompt, run, shippedPromptsDir } from '../index.js';

/** Run one case against a throwaway workspace; the directory is removed when the test's scope closes. */
const withTempDir = <A, E, R>(use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-fallback-' });

    return yield* use(root);
  });

const promptName = PROMPT_NAMES[0];

const shippedFile = () =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const dir = yield* shippedPromptsDir();

    return path.join(dir, `${promptName}.json`);
  });

const exists = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false));
  });

const readFileText = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.readFileString(file);
  });

Vitest.layer(NodeServices.layer)('Doctor.run runtime', (it) => {
  it.effect('check reports the prompt as missing and writes nothing', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const result = yield* run(root, { check: true });

        Vitest.expect(result.healthy).toBe(false);
        Vitest.expect(result.artifacts).toHaveLength(1);
        Vitest.expect(result.artifacts[0]?.name).toBe('mf-model-fallback-setup');
        Vitest.expect(result.artifacts[0]?.status).toBe('missing');
        Vitest.expect(result.artifacts[0]?.detail).toBe('not installed');
        Vitest.expect(yield* exists(yield* installedPrompt(root, promptName))).toBe(false);
      }),
    ),
  );

  it.effect('installs the prompt template and reports a repair', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const result = yield* run(root);

        Vitest.expect(result.healthy).toBe(true);
        Vitest.expect(result.status).toBe('installed');
        Vitest.expect(result.artifacts[0]?.status).toBe('installed');
        Vitest.expect(result.artifacts[0]?.target).toBe(yield* installedPrompt(root, promptName));
        Vitest.expect(yield* exists(yield* installedPrompt(root, promptName))).toBe(true);
      }),
    ),
  );

  it.effect('a check after install is ok and byte-identical to the packaged template', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        yield* run(root);

        const checked = yield* run(root, { check: true });

        Vitest.expect(checked.healthy).toBe(true);
        Vitest.expect(checked.status).toBe('ok');
        Vitest.expect(checked.artifacts[0]?.status).toBe('ok');
        Vitest.expect(yield* readFileText(yield* installedPrompt(root, promptName))).toBe(
          yield* readFileText(yield* shippedFile()),
        );
      }),
    ),
  );
});
