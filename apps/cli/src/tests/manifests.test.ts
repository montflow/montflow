import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Schema } from 'effect';
import {
  type EntryType,
  type ManifestFinding,
  type PackageListing,
  checkManifests,
  checkPackage,
} from '../artifacts/manifests.ts';
import { EMBEDDED_PAYLOAD_PATH, generateEmbeddedPayload, loadManifest } from '../index.js';

const TestLive = NodeServices.layer;

const REPO_ROOT = `${import.meta.dirname}/../../../..`;

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const SKILL = {
  kind: 'skill',
  name: 'demo',
  source: 'skills/demo',
  target: '.agents/skills/demo',
};

const TRAIT = {
  kind: 'trait',
  name: 'note',
  source: 'traits/note.md',
  target: '.agents/@montflow/traits/note.md',
};

const TOMBSTONE = { kind: 'skill', name: 'old', since: '1.1.0', hash: `sha256-${'a'.repeat(64)}` };

const FILES = ['skills/demo/SKILL.md', 'skills/demo/references/notes.md', 'traits/note.md'];

interface Fixture {
  readonly files?: ReadonlyArray<string>;
  readonly artifacts?: ReadonlyArray<Record<string, string>>;
  readonly shipped?: ReadonlyArray<string>;
  readonly manifest?: string | undefined;
}

/** A listing of `packages/mf-demo` whose files sit at `files`, every parent directory included. */
const listing = (fixture: Fixture = {}): PackageListing => {
  const entries = new Map<string, EntryType>();

  for (const file of fixture.files ?? FILES) {
    const parts = file.split('/');

    for (const [index] of parts.slice(1).entries()) {
      entries.set(parts.slice(0, index + 1).join('/'), 'directory');
    }

    entries.set(file, 'file');
  }

  return {
    dir: 'packages/mf-demo',
    packageJson: toJson({
      name: '@fixture/demo',
      files: fixture.shipped ?? ['artifacts.json', 'skills', 'traits', 'dist'],
    }),
    manifest:
      'manifest' in fixture
        ? fixture.manifest
        : toJson({
            schema: 2,
            package: '@fixture/demo',
            artifacts: fixture.artifacts ?? [SKILL, TRAIT],
            retired: [TOMBSTONE],
          }),
    entries,
  };
};

/** The `path problem` pairs a listing fails with. */
const failures = (fixture: Fixture) =>
  checkPackage(listing(fixture)).findings.map((finding) => [finding.path, finding.problem]);

Vitest.describe('checkPackage', () => {
  Vitest.it('passes a package whose manifest matches its files', () => {
    const result = checkPackage(listing());

    Vitest.expect(result.findings).toStrictEqual([]);
    Vitest.expect(result.embed?.artifacts).toHaveLength(2);
  });

  Vitest.it('fails a kind root in a package without artifacts.json', () => {
    Vitest.expect(failures({ manifest: undefined })).toStrictEqual([
      ['packages/mf-demo/skills', 'skills/ holds artifacts, but the package has no artifacts.json'],
      ['packages/mf-demo/traits', 'traits/ holds artifacts, but the package has no artifacts.json'],
    ]);

    Vitest.expect(failures({ manifest: undefined, files: ['src/index.ts'] })).toStrictEqual([]);
  });

  Vitest.it('fails a manifest that loadManifest rejects, and checks nothing else', () => {
    const result = checkPackage(listing({ artifacts: [{ ...SKILL, source: 'docs/demo' }] }));

    Vitest.expect(result).toStrictEqual({
      embed: undefined,
      findings: [
        {
          package: '@fixture/demo',
          path: 'packages/mf-demo/artifacts.json',
          problem: "artifacts[0].source must be 'skills/demo' for skill 'demo'",
          fix: 'fix the field the problem names in packages/mf-demo/artifacts.json',
        },
      ],
    });

    Vitest.expect(failures({ manifest: '{' })).toStrictEqual([
      ['packages/mf-demo/artifacts.json', 'artifacts.json is not JSON'],
    ]);
  });

  Vitest.it('fails a declared source that is missing or in the wrong form', () => {
    const cases: ReadonlyArray<readonly [ReadonlyArray<string>, string, string]> = [
      [['traits/note.md'], 'skills/demo', "skill 'demo' is declared but its source is missing"],
      [['skills/demo/README.md', 'traits/note.md'], 'skills/demo', "skill 'demo' has no SKILL.md"],
      [['skills/demo', 'traits/note.md'], 'skills/demo', "skill 'demo' must be a directory"],
      [
        ['skills/demo/SKILL.md', 'traits/note.md/x'],
        'traits/note.md',
        "trait 'note' must be a file",
      ],
    ];

    for (const [files, path, problem] of cases) {
      const result = checkPackage(listing({ files }));

      Vitest.expect(result.findings.map((finding) => finding.path)).toStrictEqual([
        `packages/mf-demo/${path}`,
      ]);
      Vitest.expect(result.findings[0]?.problem).toContain(problem);
      Vitest.expect(result.embed, 'no embed from an unreadable source').toBeUndefined();
    }
  });

  Vitest.it('fails an undeclared entry in a kind root, and skips dot entries', () => {
    const files = [...FILES, 'skills/ghost/SKILL.md', 'traits/extra.md', 'skills/.DS_Store'];

    Vitest.expect(checkPackage(listing({ files })).findings).toStrictEqual([
      {
        package: '@fixture/demo',
        path: 'packages/mf-demo/skills/ghost',
        problem: 'artifacts.json declares no skill with this source',
        fix: "add a skill entry with source 'skills/ghost' to packages/mf-demo/artifacts.json, or delete packages/mf-demo/skills/ghost",
      },
      {
        package: '@fixture/demo',
        path: 'packages/mf-demo/traits/extra.md',
        problem: 'artifacts.json declares no trait with this source',
        fix: "add a trait entry with source 'traits/extra.md' to packages/mf-demo/artifacts.json, or delete packages/mf-demo/traits/extra.md",
      },
    ] satisfies ReadonlyArray<ManifestFinding>);
  });

  Vitest.it('fails a retired artifact whose source is still on disk, once', () => {
    Vitest.expect(failures({ files: [...FILES, 'skills/old/SKILL.md'] })).toStrictEqual([
      [
        'packages/mf-demo/skills/old',
        "skill 'old' is retired since 1.1.0, but its source is still here",
      ],
    ]);
  });

  Vitest.it('fails a source or the manifest that package.json files does not ship', () => {
    Vitest.expect(failures({ shipped: ['skills', 'dist'] })).toStrictEqual([
      [
        'packages/mf-demo/artifacts.json',
        'package.json "files" does not ship artifacts.json, so the npm package lacks it',
      ],
      [
        'packages/mf-demo/traits/note.md',
        'package.json "files" does not ship traits/note.md, so the npm package lacks it',
      ],
    ]);

    Vitest.expect(
      failures({ shipped: ['./artifacts.json', 'skills/demo/', 'traits/note.md'] }),
    ).toStrictEqual([]);
  });
});

const write = (root: string, file: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const location = path.join(root, file);
    yield* fs.makeDirectory(path.dirname(location), { recursive: true });
    yield* fs.writeFileString(location, text);
  });

/** A repo whose one package ships `skills/demo` with a fresh committed embed. */
const repo = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-manifests-' });
  const pkg = path.join(root, 'packages/mf-demo');
  const manifest = { schema: 2, package: '@fixture/demo', artifacts: [SKILL], retired: [] };
  yield* write(
    pkg,
    'package.json',
    toJson({ name: '@fixture/demo', files: ['artifacts.json', 'skills'] }),
  );
  yield* write(pkg, 'artifacts.json', toJson(manifest));
  yield* write(pkg, 'skills/demo/SKILL.md', '# demo\n');
  yield* write(root, 'packages/no-package/README.md', 'not a package\n');
  const loaded = loadManifest(manifest, '@fixture/demo');

  if (!loaded.ok) return yield* Effect.die(new Error(loaded.problem));
  yield* generateEmbeddedPayload({
    packageRoot: pkg,
    manifest: loaded.manifest,
    output: path.join(pkg, EMBEDDED_PAYLOAD_PATH),
  });

  return { root, pkg };
});

Vitest.describe('checkManifests', () => {
  Vitest.it.effect('passes a fresh embed and fails a stale or missing one', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root, pkg } = yield* repo;

      Vitest.expect(yield* checkManifests(root)).toStrictEqual({ packages: 1, findings: [] });

      yield* write(pkg, 'skills/demo/SKILL.md', '# demo, edited\n');
      const stale = yield* checkManifests(root);

      Vitest.expect(stale.findings).toStrictEqual([
        {
          package: '@fixture/demo',
          path: `packages/mf-demo/${EMBEDDED_PAYLOAD_PATH}`,
          problem: 'the committed embed differs from what generate:payload writes now',
          fix: 'bun run --cwd packages/mf-demo generate:payload',
        },
      ] satisfies ReadonlyArray<ManifestFinding>);

      yield* fs.remove(path.join(pkg, EMBEDDED_PAYLOAD_PATH));

      Vitest.expect(
        (yield* checkManifests(root)).findings.map((found) => found.problem),
      ).toStrictEqual(['the embed is missing']);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('passes this repository', () =>
    Effect.gen(function* () {
      const result = yield* checkManifests(REPO_ROOT);

      Vitest.expect(result.findings).toStrictEqual([]);
      Vitest.expect(result.packages).toBeGreaterThan(0);
    }).pipe(Effect.provide(TestLive)),
  );
});
