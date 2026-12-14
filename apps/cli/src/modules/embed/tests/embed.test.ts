import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Schema } from 'effect';
import { type ArtifactManifest, generateEmbeddedPayload, loadManifest } from '../../index.js';

const TestLive = NodeServices.layer;

const fromJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

/** A path under the repo root, seven levels up from src/modules/embed/tests. */
const repoPath = (...parts: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const root = path.resolve(import.meta.dirname, '..', '..', '..', '..', '..', '..');

    return path.join(root, ...parts);
  });

const PACKAGES = [
  'mf-skills',
  'mf-prompts',
  'mf-profiles',
  'mf-references',
  'mf-mode',
  'mf-traits',
] as const;

/** Where a package's generated module lives, accepting both doctor layouts. */
const generatedPath = (pkg: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const modules = yield* repoPath('packages', pkg, 'src', 'modules', 'doctor');

    return (yield* fs.exists(modules))
      ? path.join(modules, 'embedded-payload.generated.ts')
      : yield* repoPath('packages', pkg, 'src', 'apps', 'doctor', 'embedded-payload.generated.ts');
  });

Vitest.describe('generateEmbeddedPayload', () => {
  Vitest.it.effect('one generator produces every package embedded payload', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-payload-embed-' });

      for (const pkg of PACKAGES) {
        const packageRoot = yield* repoPath('packages', pkg);

        const raw: unknown = fromJson(
          yield* fs.readFileString(path.join(packageRoot, 'artifacts.json')),
        );

        const loaded = loadManifest(raw, `@montflow/${pkg.replace(/^mf-/, '')}`);
        Vitest.expect(loaded.ok, `${pkg} manifest`).toBe(true);

        if (!loaded.ok) continue;
        const output = path.join(root, pkg, 'embedded-payload.generated.ts');

        yield* generateEmbeddedPayload({
          packageRoot,
          manifest: loaded.manifest,
          output,
        });

        // Reading the written file fails the test when nothing was written.
        const written = yield* fs.readFileString(output);
        const committed = yield* fs.readFileString(yield* generatedPath(pkg));
        Vitest.expect(written, `${pkg} embed is current`).toBe(committed);
      }
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect('embeds the prompt kind', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-payload-prompt-' });
      yield* fs.makeDirectory(path.join(root, 'prompts'));
      yield* fs.writeFileString(path.join(root, 'prompts', 'demo.json'), '{"name":"demo"}\n');

      const manifest: ArtifactManifest = {
        schema: 2,
        package: '@fixture/payload',
        artifacts: [
          {
            kind: 'prompt',
            name: 'demo',
            source: 'prompts/demo.json',
            target: '.agents/@montflow/prompts/demo.json',
          },
        ],
        retired: [],
      };

      const output = path.join(root, 'generated.ts');
      const summary = yield* generateEmbeddedPayload({ packageRoot: root, manifest, output });
      // Reading the written file fails the test when nothing was written.
      const text = yield* fs.readFileString(output);
      Vitest.expect(summary).toContain('prompt');
      Vitest.expect(text).toContain('"prompt"');
      Vitest.expect(text).toContain('"demo"');
      Vitest.expect(text).toContain('name');
    }).pipe(Effect.provide(TestLive)),
  );
});
