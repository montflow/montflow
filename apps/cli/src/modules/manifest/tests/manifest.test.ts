import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import {
  INSTALL_ROOT,
  ARTIFACT_KINDS,
  SOURCE_ROOT,
  expectedSource,
  expectedTarget,
  loadManifest,
  nameAt,
  namesOf,
} from '../index.js';

const TestLive = NodeServices.layer;

/** A path under the repo root, seven levels up from src/modules/manifest/tests. */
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

/** Read a package's `artifacts.json`, or undefined when it has none. */
const manifestText = (pkg: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = yield* repoPath('packages', pkg, 'artifacts.json');

    return (yield* fs.exists(file)) ? yield* fs.readFileString(file) : undefined;
  });

/** True when the package ships a doctor in either supported layout. */
const hasDoctor = (pkg: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const apps = yield* repoPath('packages', pkg, 'src', 'apps', 'doctor');
    const modules = yield* repoPath('packages', pkg, 'src', 'modules', 'doctor');

    return (yield* fs.exists(apps)) || (yield* fs.exists(modules));
  });

/** Parse a raw manifest fixture. */
const raw = (
  artifacts: ReadonlyArray<Record<string, string>>,
  retired: ReadonlyArray<Record<string, string>> = [],
) => ({
  schema: 2,
  package: '@fixture/payload',
  artifacts,
  retired,
});

const SKILL = {
  kind: 'skill',
  name: 'demo',
  source: 'skills/demo',
  target: '.agents/skills/demo',
} as const;

const TOMBSTONE = {
  kind: 'skill',
  name: 'old',
  since: '1.0.1',
  hash: `sha256-${'a'.repeat(64)}`,
} as const;

/** A raw manifest fixture, loose enough to hold the shapes the reader rejects. */
interface RawManifest {
  readonly schema: number;
  readonly package: string;
  readonly artifacts: ReadonlyArray<Record<string, string>>;
  readonly retired?: ReadonlyArray<Record<string, string>>;
}

/** The problem a rejected manifest reports, or `accepted`. */
const problemOf = (value: RawManifest): string => {
  const loaded = loadManifest(value, '@fixture/payload');

  return loaded.ok ? 'accepted' : loaded.problem;
};

Vitest.describe('loadManifest', () => {
  Vitest.it('every kind has a source root and an install root', () => {
    for (const kind of ARTIFACT_KINDS) {
      Vitest.expect(SOURCE_ROOT[kind]).toBeTruthy();
      Vitest.expect(INSTALL_ROOT[kind]).toBeTruthy();
    }
  });

  Vitest.it.effect('every package with a manifest has a doctor, and the reverse', () =>
    Effect.gen(function* () {
      for (const pkg of PACKAGES) {
        const text = yield* manifestText(pkg);
        const doctor = yield* hasDoctor(pkg);
        Vitest.expect(text !== undefined, `${pkg} manifest`).toBe(doctor);
      }
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it('namesOf and nameAt read the manifest in order', () => {
    const loaded = loadManifest(
      raw([
        {
          kind: 'profile',
          name: 'demo',
          source: 'profiles/demo',
          target: '.agents/@montflow/profiles/demo',
        },
        {
          kind: 'prompt',
          name: 'demo',
          source: 'prompts/demo.json',
          target: '.agents/@montflow/prompts/demo.json',
        },
      ]),
      '@fixture/payload',
    );

    Vitest.expect(namesOf(loaded, 'profile')).toStrictEqual(['demo']);
    Vitest.expect(namesOf(loaded, 'prompt')).toStrictEqual(['demo']);
    Vitest.expect(nameAt(loaded, 'prompt', 0)).toBe('demo');
    Vitest.expect(() => nameAt(loaded, 'prompt', 1)).toThrow();
  });

  Vitest.it('rejects an empty manifest so a broken package is never healthy', () => {
    const loaded = loadManifest(raw([]), '@fixture/payload');
    Vitest.expect(loaded.ok).toBe(false);
    Vitest.expect(loaded.ok ? '' : loaded.problem).toContain('at least one artifact');
  });

  Vitest.it('rejects a duplicate kind and name', () => {
    const loaded = loadManifest(
      raw([
        {
          kind: 'skill',
          name: 'demo',
          source: 'skills/demo',
          target: '.agents/skills/demo',
        },
        {
          kind: 'skill',
          name: 'demo',
          source: 'skills/demo',
          target: '.agents/skills/demo',
        },
      ]),
      '@fixture/payload',
    );

    Vitest.expect(loaded.ok).toBe(false);
    Vitest.expect(loaded.ok ? '' : loaded.problem).toContain('twice');
  });

  Vitest.it('rejects a path escape, an absolute path, and a wrong target root', () => {
    for (const source of ['../outside', '/absolute', 'skills/../escape']) {
      const loaded = loadManifest(
        raw([
          {
            kind: 'skill',
            name: 'demo',
            source,
            target: '.agents/skills/demo',
          },
        ]),
        '@fixture/payload',
      );

      Vitest.expect(loaded.ok, source).toBe(false);
    }

    const wrongRoot = loadManifest(
      raw([
        {
          kind: 'skill',
          name: 'demo',
          source: 'skills/demo',
          target: '.agents/prompts/demo',
        },
      ]),
      '@fixture/payload',
    );

    Vitest.expect(wrongRoot.ok).toBe(false);
  });

  Vitest.it('rejects a source that is not its kind root plus its name', () => {
    const PROMPT = {
      kind: 'prompt',
      name: 'demo',
      source: 'prompts/demo.json',
      target: '.agents/@montflow/prompts/demo.json',
    };

    const cases: ReadonlyArray<readonly [Record<string, string>, string]> = [
      [{ ...SKILL, source: 'docs/demo' }, "artifacts[0].source must be 'skills/demo'"],
      [{ ...SKILL, source: 'skills/nested/demo' }, "artifacts[0].source must be 'skills/demo'"],
      [{ ...PROMPT, source: 'prompts/other.json' }, "must be 'prompts/demo.json'"],
      [{ ...PROMPT, source: 'prompts/demo' }, "must be 'prompts/demo.json'"],
    ];

    for (const [entry, problem] of cases) {
      Vitest.expect(problemOf(raw([entry])), entry.source).toContain(problem);
    }

    Vitest.expect(expectedSource('trait', 'demo')).toBe('traits/demo.md');
  });
});

Vitest.describe('prompt kinds in a manifest', () => {
  Vitest.it('accepts a prompt entry and finds its installed root', () => {
    const loaded = loadManifest(
      raw([
        {
          kind: 'prompt',
          name: 'demo',
          source: 'prompts/demo.json',
          target: '.agents/@montflow/prompts/demo.json',
        },
      ]),
      '@fixture/payload',
    );

    Vitest.expect(loaded.ok).toBe(true);
    Vitest.expect(expectedTarget('prompt', 'demo')).toBe('.agents/@montflow/prompts/demo.json');
    Vitest.expect(namesOf(loaded, 'prompt')).toStrictEqual(['demo']);
  });
});

Vitest.describe('retired tombstones in a manifest', () => {
  Vitest.it('loads a schema 2 manifest with its retired entries', () => {
    Vitest.expect(loadManifest(raw([SKILL], [TOMBSTONE]), '@fixture/payload')).toStrictEqual({
      ok: true,
      manifest: {
        schema: 2,
        package: '@fixture/payload',
        artifacts: [SKILL],
        retired: [TOMBSTONE],
      },
    });
  });

  Vitest.it('rejects a schema 1 manifest and one without a retired list', () => {
    Vitest.expect(problemOf({ ...raw([SKILL]), schema: 1 })).toContain('does not decode');
    Vitest.expect(
      problemOf({ schema: 2, package: '@fixture/payload', artifacts: [SKILL] }),
    ).toContain('does not decode');
  });

  Vitest.it('rejects a tombstone with a bad kind, name, since, or hash', () => {
    const cases: ReadonlyArray<readonly [Record<string, string>, string]> = [
      [{ ...TOMBSTONE, kind: 'tier' }, 'does not decode'],
      [{ ...TOMBSTONE, name: 'Old_Skill' }, 'retired[0].name is not a slug'],
      [{ ...TOMBSTONE, since: '1.1' }, 'retired[0].since is not a MAJOR.MINOR.PATCH version'],
      [{ ...TOMBSTONE, since: '1.1.0-beta.1' }, 'retired[0].since'],
      [{ ...TOMBSTONE, hash: 'a'.repeat(64) }, 'retired[0].hash is not a sha256-'],
      [{ ...TOMBSTONE, hash: `sha256-${'A'.repeat(64)}` }, 'retired[0].hash is not a sha256-'],
    ];

    for (const [tombstone, problem] of cases) {
      Vitest.expect(problemOf(raw([SKILL], [tombstone])), problem).toContain(problem);
    }
  });

  Vitest.it('rejects a kind and name retired twice', () => {
    Vitest.expect(problemOf(raw([SKILL], [TOMBSTONE, { ...TOMBSTONE, since: '1.2.0' }]))).toBe(
      'artifacts.json retires skill:old twice',
    );
  });

  Vitest.it('rejects an artifact that ships and is retired at once', () => {
    Vitest.expect(problemOf(raw([SKILL], [{ ...TOMBSTONE, name: 'demo' }]))).toContain(
      'both ships and retires skill:demo',
    );
  });
});
