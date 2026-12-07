import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Schema } from 'effect';

const fromJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

interface RootManifest {
  readonly scripts: Readonly<Record<string, string>>;
}

/** The root package.json scripts, read through the FileSystem service. */
const scripts = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.resolve(import.meta.dirname, '..', '..', '..', '..', '..', '..', '..');
  const text = yield* fs.readFileString(path.join(root, 'package.json'));

  // SAFETY: the root package.json is this repository's own file; a malformed
  // one fails the first assertion instead of being trusted.
  return (fromJson(text) as RootManifest).scripts;
});

const MANIFEST_PACKAGES = [
  'skills',
  'prompts',
  'profiles',
  'references',
  'model-fallback',
  'mode',
] as const;

Vitest.describe('root scripts', () => {
  Vitest.it.effect('every check cell that runs doctor is report-only', () =>
    Effect.gen(function* () {
      const violations: Array<string> = [];

      for (const [name, command] of Object.entries(yield* scripts)) {
        if (!name.endsWith(':check')) continue;

        for (const match of command.matchAll(/\bdoctor\b([^&|;]*)/g)) {
          const tail = match[1] ?? '';

          if (!tail.trimStart().startsWith('--check')) {
            violations.push(`${name}: ${command}`);
          }
        }
      }

      Vitest.expect(violations).toStrictEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('every package with a manifest has a check cell that mf-check runs', () =>
    Effect.gen(function* () {
      const all = yield* scripts;
      const check = all['mf-check'] ?? '';

      for (const pkg of MANIFEST_PACKAGES) {
        const cell = `mf-${pkg}:check`;
        Vitest.expect(all[cell], `${cell} exists`).toBeDefined();
        Vitest.expect(check, `${cell} is in mf-check`).toContain(cell);
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('mf-doctor repairs every package with a manifest and never checks', () =>
    Effect.gen(function* () {
      const command = (yield* scripts)['mf-doctor'];
      Vitest.expect(command).toBeDefined();

      for (const pkg of MANIFEST_PACKAGES) {
        Vitest.expect(command).toContain(`apps/cli cli ${pkg} doctor`);
      }

      Vitest.expect(command).not.toContain('--check');
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
