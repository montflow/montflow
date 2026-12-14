import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import type { PlatformError } from 'effect/PlatformError';
import {
  type EmbeddedPayload,
  type ArtifactManifest,
  loadManifest,
  runPayloadDoctor,
} from '../../index.js';

/**
 * The engine's contract: every kind installs from one manifest, `check` never
 * writes, and one blocked payload never aborts the rest of the run.
 */

const TestLive = NodeServices.layer;

const EMPTY: EmbeddedPayload = { skill: {}, profile: {}, prompt: {}, principle: {}, playbook: {} };

const MANIFEST: ArtifactManifest = {
  schema: 2,
  package: '@montflow/fixture',
  artifacts: [
    {
      kind: 'skill',
      name: 'demo-skill',
      source: 'skills/demo-skill',
      target: '.agents/skills/demo-skill',
    },
    {
      kind: 'profile',
      name: 'demo-profile',
      source: 'profiles/demo-profile',
      target: '.agents/@montflow/profiles/demo-profile',
    },
    {
      kind: 'prompt',
      name: 'demo-prompt',
      source: 'prompts/demo-prompt.json',
      target: '.agents/@montflow/prompts/demo-prompt.json',
    },
  ],
  retired: [],
};

const SKILL_FILES = { 'SKILL.md': '# demo skill\n', 'CHANGELOG.md': '# changelog\n' };

const PROFILE_FILES = { 'PROFILE.md': '# demo profile\n' };

const PROMPT_TEXT = '{"name":"demo-prompt"}\n';

const SKILL_TARGET = '.agents/skills/demo-skill/SKILL.md';

const PROMPT_TARGET = '.agents/@montflow/prompts/demo-prompt.json';

/** A path under a base directory. */
const installed = (base: string, target: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;

    return path.join(base, target);
  });

/** Write `text` at `target` under `base`, creating parent directories first. */
const writeAt = (base: string, target: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(base, target);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, text);
  });

const readAt = (base: string, target: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.readFileString(yield* installed(base, target));
  });

const existsAt = (base: string, target: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.exists(yield* installed(base, target));
  });

const removeAt = (base: string, target: string, options?: { readonly recursive?: boolean }) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    yield* fs.remove(yield* installed(base, target), options);
  });

/** A workspace root and the package tree the manifest points at, removed when the test's scope closes. */
const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-payload-doctor-' });

  for (const [file, text] of Object.entries(SKILL_FILES)) {
    yield* writeAt(root, `package/skills/demo-skill/${file}`, text);
  }

  for (const [file, text] of Object.entries(PROFILE_FILES)) {
    yield* writeAt(root, `package/profiles/demo-profile/${file}`, text);
  }

  yield* writeAt(root, 'package/prompts/demo-prompt.json', PROMPT_TEXT);

  return { root, pkg: yield* installed(root, 'package') };
});

const run = (root: string, pkg: string, check = false, embedded: EmbeddedPayload = EMPTY) =>
  runPayloadDoctor(
    root,
    { ok: true, manifest: MANIFEST },
    {
      check,
      packageRoot: pkg,
      embedded,
      invocation: 'mf-fixture doctor',
      subject: 'fixtures',
    },
  );

/** Every path under a root, relative, with bytes, for a no-write comparison. */
const snapshot = (root: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const out: Array<string> = [];

    const walk = (dir: string): Effect.Effect<void, PlatformError> =>
      Effect.gen(function* () {
        const names = (yield* fs.readDirectory(dir)).toSorted((a, b) => a.localeCompare(b));

        for (const name of names) {
          const full = path.join(dir, name);
          const relative = path.relative(root, full);
          // stat follows links, so a symlink is detected by reading its target.
          const link = yield* fs.readLink(full).pipe(Effect.orElseSucceed(() => undefined));

          if (link !== undefined) {
            out.push(`${relative} -> ${link}`);
            continue;
          }

          const info = yield* fs.stat(full);

          if (info.type === 'Directory') {
            out.push(`${relative}/`);
            yield* walk(full);
          } else {
            out.push(`${relative}:${yield* fs.readFileString(full)}`);
          }
        }
      });

    if (yield* fs.exists(root)) yield* walk(root);

    return out;
  });

Vitest.describe('runPayloadDoctor', () => {
  Vitest.it.effect('check reports every kind missing and writes nothing at all', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      const before = yield* snapshot(root);
      const result = yield* run(root, pkg, true);
      Vitest.expect(result.healthy).toBe(false);
      Vitest.expect(result.status).toBe('drifted');
      Vitest.expect(result.payloads.map((payload) => payload.status)).toStrictEqual([
        'missing',
        'missing',
        'missing',
      ]);
      Vitest.expect(yield* existsAt(root, '.agents')).toBe(false);
      Vitest.expect(yield* snapshot(root)).toStrictEqual(before);
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect('repairs every kind from one command and then re-reports healthy', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      const first = yield* run(root, pkg);
      Vitest.expect(first.healthy).toBe(true);
      Vitest.expect(first.status).toBe('installed');
      Vitest.expect(first.payloads.map((payload) => payload.status)).toStrictEqual([
        'installed',
        'installed',
        'installed',
      ]);
      Vitest.expect(yield* readAt(root, PROMPT_TARGET)).toBe(PROMPT_TEXT);
      Vitest.expect(yield* readAt(root, '.agents/@montflow/profiles/demo-profile/PROFILE.md')).toBe(
        PROFILE_FILES['PROFILE.md'],
      );

      const second = yield* run(root, pkg, true);
      Vitest.expect(second.healthy).toBe(true);
      Vitest.expect(second.status).toBe('ok');
      Vitest.expect(second.payloads.every((payload) => payload.status === 'ok')).toBe(true);
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect('reports stale for changed bytes and repairs them', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* run(root, pkg);
      yield* writeAt(root, SKILL_TARGET, '# hand edited\n');
      yield* writeAt(root, PROMPT_TARGET, '{"stale":true}\n');

      const checked = yield* run(root, pkg, true);
      Vitest.expect(checked.healthy).toBe(false);
      Vitest.expect(checked.payloads[0]?.status).toBe('stale');
      Vitest.expect(checked.payloads[2]?.status).toBe('stale');
      Vitest.expect(yield* readAt(root, SKILL_TARGET)).toBe('# hand edited\n');
      Vitest.expect(yield* readAt(root, PROMPT_TARGET)).toBe('{"stale":true}\n');

      const repaired = yield* run(root, pkg);
      Vitest.expect(repaired.healthy).toBe(true);
      Vitest.expect(repaired.payloads[0]?.status).toBe('repaired');
      Vitest.expect(repaired.payloads[2]?.status).toBe('repaired');
      Vitest.expect(yield* readAt(root, SKILL_TARGET)).toBe(SKILL_FILES['SKILL.md']);
      Vitest.expect(yield* readAt(root, PROMPT_TARGET)).toBe(PROMPT_TEXT);
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect('reports mismatched for a partial install and restores the missing file', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* run(root, pkg);
      const changelog = '.agents/skills/demo-skill/CHANGELOG.md';
      yield* removeAt(root, changelog);

      const checked = yield* run(root, pkg, true);
      Vitest.expect(checked.payloads[0]?.status).toBe('mismatched');
      Vitest.expect(checked.payloads[0]?.detail).toContain('CHANGELOG.md');
      Vitest.expect(yield* existsAt(root, changelog)).toBe(false);

      const repaired = yield* run(root, pkg);
      Vitest.expect(repaired.payloads[0]?.status).toBe('repaired');
      Vitest.expect(yield* existsAt(root, changelog)).toBe(true);
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect('keeps extra installed files as user data and stays healthy', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* run(root, pkg);
      const stray = '.agents/skills/demo-skill/stray.md';
      yield* writeAt(root, stray, 'mine\n');

      const checked = yield* run(root, pkg, true);
      Vitest.expect(checked.healthy).toBe(true);
      Vitest.expect(checked.payloads[0]?.status).toBe('ok');
      Vitest.expect(checked.payloads[0]?.extras).toStrictEqual(['stray.md']);

      const repaired = yield* run(root, pkg);
      Vitest.expect(repaired.payloads[0]?.status).toBe('present');
      Vitest.expect(yield* readAt(root, stray)).toBe('mine\n');
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect('blocks a symlinked tree in both modes and never writes through it', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { root, pkg } = yield* fixture;
      yield* run(root, pkg);
      const target = yield* installed(root, '.agents/skills/demo-skill');
      const outside = yield* installed(root, 'outside-skill');
      yield* writeAt(root, 'outside-skill/SKILL.md', 'outside\n');
      yield* removeAt(root, '.agents/skills/demo-skill', { recursive: true });
      yield* fs.symlink(outside, target);

      const checked = yield* run(root, pkg, true);
      const blocked = checked.payloads[0];
      Vitest.expect(blocked?.status).toBe('blocked');
      Vitest.expect(blocked?.failure?.code).toBe('doctor.symlink');
      Vitest.expect(checked.message).not.toContain('Run: mf-fixture doctor');

      const repaired = yield* run(root, pkg);
      Vitest.expect(repaired.payloads[0]?.status).toBe('blocked');
      Vitest.expect(yield* readAt(root, 'outside-skill/SKILL.md')).toBe('outside\n');
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect('reports a payload whose source and embed are both absent with its fix', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* removeAt(pkg, 'skills/demo-skill', { recursive: true });

      const checked = yield* run(root, pkg, true);
      const blocked = checked.payloads[0];
      Vitest.expect(blocked?.status).toBe('blocked');
      Vitest.expect(blocked?.failure?.code).toBe('doctor.payload');
      Vitest.expect(checked.message).toContain("skill 'demo-skill'");
      Vitest.expect(checked.message).toContain('not embedded in this build');
      Vitest.expect(checked.message).toContain('Fix: Reinstall @montflow/fixture');
      Vitest.expect(checked.message).toContain('mf-fixture doctor');
      // The other entries still ran.
      Vitest.expect(checked.payloads.slice(1).map((payload) => payload.status)).toStrictEqual([
        'missing',
        'missing',
      ]);
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect('uses the embedded bytes when the package directory is absent', () =>
    Effect.gen(function* () {
      const { root } = yield* fixture;

      const embedded: EmbeddedPayload = {
        ...EMPTY,
        skill: { 'demo-skill': SKILL_FILES },
      };

      const result = yield* run(root, 'does-not-exist', false, embedded);
      Vitest.expect(result.healthy).toBe(false);
      Vitest.expect(result.payloads[0]?.status).toBe('installed');
      Vitest.expect(result.payloads[0]?.source).toBe('embedded in this build');
      Vitest.expect(yield* readAt(root, SKILL_TARGET)).toBe(SKILL_FILES['SKILL.md']);
      // The entries with no embed and no source are blocked, not silently skipped.
      Vitest.expect(result.payloads.slice(1).map((payload) => payload.status)).toStrictEqual([
        'blocked',
        'blocked',
      ]);
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect('a broken manifest is a blocked run, never an empty success', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const { root, pkg } = yield* fixture;

      const loaded = loadManifest(
        { schema: 2, package: '@montflow/fixture', artifacts: [], retired: [] },
        '@montflow/fixture',
      );

      const result = yield* runPayloadDoctor(root, loaded, {
        check: true,
        packageRoot: pkg,
        embedded: EMPTY,
        invocation: 'mf-fixture doctor',
      });

      Vitest.expect(result.healthy).toBe(false);
      Vitest.expect(result.status).toBe('drifted');
      Vitest.expect(result.manifestFailure?.code).toBe('doctor.manifest-missing');
      Vitest.expect(result.message).toContain('payload manifest');
      Vitest.expect(yield* fs.exists(root)).toBe(true);
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect('check leaves a broken tree byte-identical', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* run(root, pkg);
      yield* writeAt(root, SKILL_TARGET, 'stale\n');
      yield* writeAt(root, '.agents/skills/demo-skill/extra.md', 'extra\n');
      const before = yield* snapshot(root);
      yield* run(root, pkg, true);
      Vitest.expect(yield* snapshot(root)).toStrictEqual(before);
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect('installs principle and playbook trees under their own stores', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-payload-mode-' });
      const pkg = yield* installed(root, 'package');
      yield* writeAt(root, 'package/principles/fix-root-causes/PRINCIPLE.md', '# principle\n');
      yield* writeAt(root, 'package/playbooks/bug-fix/PLAYBOOK.md', '# playbook\n');

      const manifest: ArtifactManifest = {
        schema: 2,
        package: '@montflow/fixture',
        artifacts: [
          {
            kind: 'principle',
            name: 'fix-root-causes',
            source: 'principles/fix-root-causes',
            target: '.agents/@montflow/principles/fix-root-causes',
          },
          {
            kind: 'playbook',
            name: 'bug-fix',
            source: 'playbooks/bug-fix',
            target: '.agents/@montflow/playbooks/bug-fix',
          },
        ],
        retired: [],
      };

      const result = yield* runPayloadDoctor(
        root,
        { ok: true, manifest },
        { check: false, packageRoot: pkg, embedded: EMPTY, invocation: 'mf-fixture doctor' },
      );

      Vitest.expect(result.healthy).toBe(true);
      Vitest.expect(result.principles.map((payload) => payload.status)).toStrictEqual([
        'installed',
      ]);
      Vitest.expect(result.playbooks.map((payload) => payload.status)).toStrictEqual(['installed']);
      Vitest.expect(
        yield* readAt(root, '.agents/@montflow/principles/fix-root-causes/PRINCIPLE.md'),
      ).toBe('# principle\n');
      Vitest.expect(yield* readAt(root, '.agents/@montflow/playbooks/bug-fix/PLAYBOOK.md')).toBe(
        '# playbook\n',
      );
    }).pipe(Effect.provide(TestLive)),
  );
});
