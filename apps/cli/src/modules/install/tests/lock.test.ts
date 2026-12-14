import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import { type Lock, LOCK_FILE, hashArtifact, readLock, writeLock } from '../../../config/index.js';
import {
  type DoctorOptions,
  type EmbeddedPayload,
  type ArtifactEntry,
  type RetiredEntry,
  MONTFLOW_VERSION,
  runPayloadDoctor,
} from '../../index.js';

/**
 * Doctor on the lock: which copies are montflow's and unedited (`managed`),
 * edited, dropped by the package (`orphan`), or the user's own (`user`).
 */

const TestLive = NodeServices.layer;

const EMPTY: EmbeddedPayload = { skill: {}, profile: {}, prompt: {}, principle: {}, playbook: {} };

const OWNER = '@montflow/fixture';

const SKILL: ArtifactEntry = {
  kind: 'skill',
  name: 'demo-skill',
  source: 'skills/demo-skill',
  target: '.agents/skills/demo-skill',
};

const PROFILE: ArtifactEntry = {
  kind: 'profile',
  name: 'demo-profile',
  source: 'profiles/demo-profile',
  target: '.agents/@montflow/profiles/demo-profile',
};

const SKILL_FILE = `${SKILL.target}/SKILL.md`;

const PROFILE_FILE = `${PROFILE.target}/PROFILE.md`;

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
    const path = yield* Path.Path;

    return yield* fs.readFileString(path.join(base, target));
  });

const existsAt = (base: string, target: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    return yield* fs.exists(path.join(base, target));
  });

/** A repo root plus the package tree its manifest points at. */
const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-doctor-lock-' });
  yield* writeAt(root, 'package/skills/demo-skill/SKILL.md', '# demo skill\n');
  yield* writeAt(root, 'package/profiles/demo-profile/PROFILE.md', '# demo profile\n');

  return { root, pkg: path.join(root, 'package') };
});

const doctor = (
  root: string,
  pkg: string,
  artifacts: ReadonlyArray<ArtifactEntry>,
  options: Partial<Pick<DoctorOptions, 'check' | 'retire'>> & {
    readonly retired?: ReadonlyArray<RetiredEntry>;
  } = {},
) => {
  const { retired = [], ...rest } = options;

  return runPayloadDoctor(
    root,
    { ok: true, manifest: { schema: 2, package: OWNER, artifacts, retired } },
    { packageRoot: pkg, embedded: EMPTY, invocation: 'mf fixture doctor', ...rest },
  );
};

const OLD_TARGET = '.agents/@montflow/principles/old-rule';

const OLD_FILE = `${OLD_TARGET}/PRINCIPLE.md`;

/** The bytes the last release that shipped `old-rule` installed. */
const OLD_TEXT = '# old rule\n';

/** A tombstone for `old-rule`, hashed from the bytes its last release installed. */
const tombstone = (root: string) =>
  Effect.gen(function* () {
    yield* writeAt(root, 'released/old-rule/PRINCIPLE.md', OLD_TEXT);

    const retired: RetiredEntry = {
      kind: 'principle',
      name: 'old-rule',
      since: '1.1.0',
      hash: yield* hashArtifact(root, 'released/old-rule', 'tree'),
    };

    return retired;
  });

/** A caller that retires one standalone skill, as `mf skills doctor` does. */
const retireSynced = () =>
  Effect.succeed([{ path: '.agents/skills/synced', reason: 'deselected' }]);

const lockOf = (root: string) =>
  readLock(root).pipe(
    Effect.flatMap((lock) =>
      lock === undefined ? Effect.die('doctor wrote no lock.json') : Effect.succeed(lock),
    ),
  );

Vitest.describe('runPayloadDoctor on the lock', () => {
  Vitest.it.effect('repair records each artifact and its hash; check writes no lock', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* doctor(root, pkg, [SKILL, PROFILE], { check: true });
      Vitest.expect(yield* existsAt(root, LOCK_FILE)).toBe(false);

      const installed = yield* doctor(root, pkg, [SKILL, PROFILE]);
      Vitest.expect(installed.payloads.map((payload) => payload.state)).toStrictEqual([
        'managed',
        'managed',
      ]);

      Vitest.expect(yield* lockOf(root)).toStrictEqual({
        montflow: MONTFLOW_VERSION,
        artifacts: {
          [PROFILE.target]: {
            kind: 'profile',
            package: OWNER,
            hash: yield* hashArtifact(root, PROFILE.target, 'tree'),
          },
          [SKILL.target]: {
            kind: 'skill',
            package: OWNER,
            hash: yield* hashArtifact(root, SKILL.target, 'tree'),
          },
        },
      });
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('reports an edited skill as edited, then overwrites it', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* doctor(root, pkg, [SKILL]);
      yield* writeAt(root, SKILL_FILE, '# my edit\n');

      const checked = yield* doctor(root, pkg, [SKILL], { check: true });
      Vitest.expect(checked.healthy).toBe(false);
      Vitest.expect(checked.skills[0]).toMatchObject({ state: 'edited', status: 'stale' });
      Vitest.expect(checked.skills[0]?.detail).toContain('edited locally');
      Vitest.expect(checked.message).toContain('demo-skill (edited)');
      Vitest.expect(yield* readAt(root, SKILL_FILE)).toBe('# my edit\n');

      const repaired = yield* doctor(root, pkg, [SKILL]);
      Vitest.expect(repaired.skills[0]).toMatchObject({ state: 'edited', status: 'repaired' });
      Vitest.expect(yield* readAt(root, SKILL_FILE)).toBe('# demo skill\n');

      const after = yield* doctor(root, pkg, [SKILL], { check: true });
      Vitest.expect(after.skills[0]).toMatchObject({ state: 'managed', status: 'ok' });
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('updates an unedited copy when the package changes', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* doctor(root, pkg, [SKILL]);
      yield* writeAt(pkg, 'skills/demo-skill/SKILL.md', '# demo skill v2\n');

      const checked = yield* doctor(root, pkg, [SKILL], { check: true });
      Vitest.expect(checked.skills[0]).toMatchObject({ state: 'managed', status: 'stale' });

      const repaired = yield* doctor(root, pkg, [SKILL]);
      Vitest.expect(repaired.skills[0]).toMatchObject({ state: 'managed', status: 'repaired' });
      Vitest.expect(yield* readAt(root, SKILL_FILE)).toBe('# demo skill v2\n');
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('keeps an ejected, edited skill and stays healthy', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* doctor(root, pkg, [SKILL]);
      const recorded = yield* lockOf(root);
      yield* writeAt(
        root,
        '.agents/@montflow/config.json',
        '{"skills":{"eject":["demo-skill"]}}\n',
      );
      yield* writeAt(root, SKILL_FILE, '# ours now\n');

      const checked = yield* doctor(root, pkg, [SKILL], { check: true });
      Vitest.expect(checked.healthy).toBe(true);
      Vitest.expect(checked.skills[0]).toMatchObject({ state: 'edited', status: 'ok' });
      Vitest.expect(checked.skills[0]?.detail).toContain('ejected');

      const repaired = yield* doctor(root, pkg, [SKILL]);
      Vitest.expect(repaired.healthy).toBe(true);
      Vitest.expect(repaired.skills[0]).toMatchObject({ state: 'edited', status: 'present' });
      Vitest.expect(yield* readAt(root, SKILL_FILE)).toBe('# ours now\n');
      Vitest.expect(yield* lockOf(root)).toStrictEqual(recorded);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('adopts a pre-lock copy equal to the package and flags one that differs', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* writeAt(root, SKILL_FILE, '# demo skill\n');
      yield* writeAt(root, PROFILE_FILE, '# changed before the lock\n');

      const checked = yield* doctor(root, pkg, [SKILL, PROFILE], { check: true });
      Vitest.expect(
        checked.payloads.map((payload) => [payload.state, payload.status]),
      ).toStrictEqual([
        ['managed', 'ok'],
        ['edited', 'stale'],
      ]);

      yield* doctor(root, pkg, [SKILL, PROFILE]);
      Vitest.expect(Object.keys((yield* lockOf(root)).artifacts)).toStrictEqual([
        PROFILE.target,
        SKILL.target,
      ]);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('reports a payload the manifest dropped as orphan and repair deletes it', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* doctor(root, pkg, [SKILL, PROFILE]);

      const checked = yield* doctor(root, pkg, [SKILL], { check: true });
      Vitest.expect(checked.healthy).toBe(false);
      Vitest.expect(checked.profiles[0]).toMatchObject({
        name: 'demo-profile',
        state: 'orphan',
        status: 'stale',
      });
      Vitest.expect(yield* existsAt(root, PROFILE.target)).toBe(true);

      const repaired = yield* doctor(root, pkg, [SKILL]);
      Vitest.expect(repaired.healthy).toBe(true);
      Vitest.expect(repaired.profiles[0]).toMatchObject({ state: 'orphan', status: 'removed' });
      Vitest.expect(yield* existsAt(root, PROFILE.target)).toBe(false);
      Vitest.expect(Object.keys((yield* lockOf(root)).artifacts)).toStrictEqual([SKILL.target]);

      const after = yield* doctor(root, pkg, [SKILL], { check: true });
      Vitest.expect(after.healthy).toBe(true);
      Vitest.expect(after.profiles).toStrictEqual([]);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('keeps an edited orphan and its lock entry, with a warning', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* doctor(root, pkg, [SKILL, PROFILE]);
      yield* writeAt(root, PROFILE_FILE, '# still mine\n');

      const repaired = yield* doctor(root, pkg, [SKILL]);
      Vitest.expect(repaired.healthy).toBe(true);
      Vitest.expect(repaired.profiles[0]).toMatchObject({ state: 'orphan', status: 'present' });
      Vitest.expect(repaired.message).toContain('! demo-profile (orphan)');
      Vitest.expect(yield* readAt(root, PROFILE_FILE)).toBe('# still mine\n');
      Vitest.expect((yield* lockOf(root)).artifacts[PROFILE.target]).toBeDefined();
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('treats OS junk files as no edit, in check and repair alike', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* doctor(root, pkg, [SKILL, PROFILE]);
      const recorded = yield* lockOf(root);
      yield* writeAt(root, `${SKILL.target}/.DS_Store`, 'finder');
      yield* writeAt(root, `${SKILL.target}/Thumbs.db`, 'explorer');
      yield* writeAt(root, `${PROFILE.target}/desktop.ini`, 'explorer');

      const checked = yield* doctor(root, pkg, [SKILL], { check: true });
      Vitest.expect(checked.skills[0]).toMatchObject({ state: 'managed', status: 'ok' });
      Vitest.expect(checked.profiles[0]).toMatchObject({ state: 'orphan', status: 'stale' });

      const repaired = yield* doctor(root, pkg, [SKILL]);
      Vitest.expect(repaired.skills[0]).toMatchObject({ state: 'managed', status: 'present' });
      Vitest.expect(repaired.profiles[0]).toMatchObject({ state: 'orphan', status: 'removed' });
      Vitest.expect(yield* existsAt(root, PROFILE.target)).toBe(false);
      Vitest.expect((yield* lockOf(root)).artifacts[SKILL.target]).toStrictEqual(
        recorded.artifacts[SKILL.target],
      );
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('reports an unlisted skill as user and never touches it', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* writeAt(root, '.agents/skills/mine/SKILL.md', '# mine\n');

      const checked = yield* doctor(root, pkg, [SKILL], { check: true });
      Vitest.expect(checked.user).toMatchObject([{ name: 'mine', kind: 'skill', state: 'user' }]);
      Vitest.expect(checked.message).toContain('mine (user)');

      const repaired = yield* doctor(root, pkg, [SKILL]);
      Vitest.expect(repaired.healthy).toBe(true);
      Vitest.expect(repaired.user.map((payload) => payload.name)).toStrictEqual(['mine']);
      Vitest.expect(yield* readAt(root, '.agents/skills/mine/SKILL.md')).toBe('# mine\n');
      Vitest.expect((yield* lockOf(root)).artifacts['.agents/skills/mine']).toBeUndefined();
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect("never reports a store's extensions directory as user", () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* writeAt(pkg, 'principles/demo/PRINCIPLE.md', '# demo principle\n');

      const principle: ArtifactEntry = {
        kind: 'principle',
        name: 'demo',
        source: 'principles/demo',
        target: '.agents/@montflow/principles/demo',
      };

      yield* writeAt(root, '.agents/@montflow/principles/extensions/demo/PRINCIPLE.md', '# ours\n');
      yield* writeAt(root, '.agents/@montflow/principles/house-rule/PRINCIPLE.md', '# ours\n');

      const checked = yield* doctor(root, pkg, [principle], { check: true });
      Vitest.expect(checked.user.map((payload) => payload.name)).toStrictEqual(['house-rule']);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect("preserves other packages' lock entries and never calls them user", () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* writeAt(root, '.agents/skills/other/SKILL.md', '# other\n');

      const other: Lock['artifacts'] = {
        '.agents/skills/other': {
          kind: 'skill',
          package: '@montflow/other',
          hash: yield* hashArtifact(root, '.agents/skills/other', 'tree'),
        },
      };

      yield* writeLock(root, { montflow: MONTFLOW_VERSION, artifacts: other });

      const repaired = yield* doctor(root, pkg, [SKILL]);
      Vitest.expect(repaired.user).toStrictEqual([]);
      Vitest.expect(repaired.payloads.map((payload) => payload.name)).toStrictEqual(['demo-skill']);
      Vitest.expect((yield* lockOf(root)).artifacts).toMatchObject(other);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('reports a montflow update as drift and records the new version', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* doctor(root, pkg, [SKILL]);
      yield* writeLock(root, { ...(yield* lockOf(root)), montflow: '0.0.1' });

      const checked = yield* doctor(root, pkg, [SKILL], { check: true });
      Vitest.expect(checked.healthy).toBe(false);
      Vitest.expect(checked.montflowUpdate).toStrictEqual({ from: '0.0.1', to: MONTFLOW_VERSION });
      Vitest.expect(checked.message).toContain(`montflow updated 0.0.1 → ${MONTFLOW_VERSION}`);
      Vitest.expect(checked.message).toContain('Run: mf fixture doctor');

      const repaired = yield* doctor(root, pkg, [SKILL]);
      Vitest.expect(repaired.healthy).toBe(true);
      Vitest.expect((yield* lockOf(root)).montflow).toBe(MONTFLOW_VERSION);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('retires the entries a caller names, whatever package owns them', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* writeAt(root, '.agents/skills/synced/SKILL.md', '# synced\n');

      yield* writeLock(root, {
        montflow: MONTFLOW_VERSION,
        artifacts: {
          '.agents/skills/synced': {
            kind: 'skill',
            package: 'montflow',
            hash: yield* hashArtifact(root, '.agents/skills/synced', 'tree'),
          },
        },
      });

      const repaired = yield* doctor(root, pkg, [SKILL], { retire: retireSynced });
      Vitest.expect(repaired.skills[1]).toMatchObject({ name: 'synced', status: 'removed' });
      Vitest.expect(yield* existsAt(root, '.agents/skills/synced')).toBe(false);
      Vitest.expect((yield* lockOf(root)).artifacts['.agents/skills/synced']).toBeUndefined();
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect(
    'deletes an unedited retired copy the lock does not name, then reports none',
    () =>
      Effect.gen(function* () {
        const { root, pkg } = yield* fixture;
        const retired = [yield* tombstone(root)];
        yield* writeAt(root, OLD_FILE, OLD_TEXT);

        const repaired = yield* doctor(root, pkg, [SKILL], { retired });
        Vitest.expect(repaired.healthy).toBe(true);
        Vitest.expect(repaired.principles).toMatchObject([
          { name: 'old-rule', state: 'orphan', status: 'removed' },
        ]);
        Vitest.expect(repaired.principles[0]?.detail).toContain(
          'retired by @montflow/fixture in 1.1.0',
        );
        Vitest.expect(yield* existsAt(root, OLD_TARGET)).toBe(false);
        Vitest.expect((yield* lockOf(root)).artifacts[OLD_TARGET]).toBeUndefined();

        const again = yield* doctor(root, pkg, [SKILL], { retired });
        Vitest.expect(again.status).toBe('present');
        Vitest.expect(again.payloads.map((payload) => payload.name)).toStrictEqual(['demo-skill']);
      }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect(
    'keeps an edited retired copy with a warning naming its release and next step',
    () =>
      Effect.gen(function* () {
        const { root, pkg } = yield* fixture;
        const retired = [yield* tombstone(root)];
        yield* writeAt(root, OLD_FILE, '# my rule now\n');

        const repaired = yield* doctor(root, pkg, [SKILL], { retired });
        Vitest.expect(repaired.healthy).toBe(true);
        Vitest.expect(repaired.principles).toMatchObject([
          { name: 'old-rule', state: 'orphan', status: 'present' },
        ]);
        Vitest.expect(repaired.principles[0]?.detail).toContain('in 1.1.0');
        Vitest.expect(repaired.principles[0]?.detail).toContain(
          'Move it to your own artifact or delete it',
        );
        Vitest.expect(repaired.message).toContain('! old-rule (orphan)');
        Vitest.expect(yield* readAt(root, OLD_FILE)).toBe('# my rule now\n');
        Vitest.expect((yield* lockOf(root)).artifacts[OLD_TARGET]).toBeUndefined();

        const checked = yield* doctor(root, pkg, [SKILL], { retired, check: true });
        Vitest.expect(checked.healthy).toBe(true);
        Vitest.expect(checked.principles).toMatchObject([{ name: 'old-rule', status: 'ok' }]);
      }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('check reports an unedited retired copy as stale and deletes nothing', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      const retired = [yield* tombstone(root)];
      yield* writeAt(root, OLD_FILE, OLD_TEXT);

      const checked = yield* doctor(root, pkg, [SKILL], { retired, check: true });
      Vitest.expect(checked.healthy).toBe(false);
      Vitest.expect(checked.principles).toMatchObject([
        { name: 'old-rule', state: 'orphan', status: 'stale' },
      ]);
      Vitest.expect(checked.message).toContain('Run: mf fixture doctor');
      Vitest.expect(yield* readAt(root, OLD_FILE)).toBe(OLD_TEXT);
      Vitest.expect(yield* existsAt(root, LOCK_FILE)).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect(
    'retires a lock-recorded retired copy, names the retirement, and drops its entry',
    () =>
      Effect.gen(function* () {
        const { root, pkg } = yield* fixture;
        const retired = [yield* tombstone(root)];
        yield* writeAt(root, OLD_FILE, OLD_TEXT);

        yield* writeLock(root, {
          montflow: MONTFLOW_VERSION,
          artifacts: {
            [OLD_TARGET]: {
              kind: 'principle',
              package: OWNER,
              hash: yield* hashArtifact(root, OLD_TARGET, 'tree'),
            },
          },
        });

        const repaired = yield* doctor(root, pkg, [SKILL], { retired });
        Vitest.expect(repaired.principles).toMatchObject([
          { name: 'old-rule', state: 'orphan', status: 'removed' },
        ]);
        Vitest.expect(repaired.principles[0]?.detail).toContain(
          'retired by @montflow/fixture in 1.1.0',
        );
        Vitest.expect(yield* existsAt(root, OLD_TARGET)).toBe(false);
        Vitest.expect((yield* lockOf(root)).artifacts[OLD_TARGET]).toBeUndefined();
      }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('reports no row for a retired artifact that is not on disk', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      const retired = [yield* tombstone(root)];

      const checked = yield* doctor(root, pkg, [SKILL], { retired, check: true });
      Vitest.expect(checked.payloads.map((payload) => payload.name)).toStrictEqual(['demo-skill']);

      const repaired = yield* doctor(root, pkg, [SKILL], { retired });
      Vitest.expect(repaired.payloads.map((payload) => payload.name)).toStrictEqual(['demo-skill']);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('never lists a retired copy as user', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      const retired = [yield* tombstone(root)];
      yield* writeAt(pkg, 'principles/demo/PRINCIPLE.md', '# demo principle\n');

      const principle: ArtifactEntry = {
        kind: 'principle',
        name: 'demo',
        source: 'principles/demo',
        target: '.agents/@montflow/principles/demo',
      };

      yield* writeAt(root, OLD_FILE, '# my rule now\n');
      yield* writeAt(root, '.agents/@montflow/principles/house-rule/PRINCIPLE.md', '# ours\n');

      const checked = yield* doctor(root, pkg, [principle], { retired, check: true });
      Vitest.expect(checked.user.map((payload) => payload.name)).toStrictEqual(['house-rule']);

      const repaired = yield* doctor(root, pkg, [principle], { retired });
      Vitest.expect(repaired.user.map((payload) => payload.name)).toStrictEqual(['house-rule']);
      Vitest.expect(repaired.principles.map((payload) => payload.name)).toStrictEqual([
        'demo',
        'old-rule',
      ]);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('blocks the run on a lock that does not decode and writes nothing', () =>
    Effect.gen(function* () {
      const { root, pkg } = yield* fixture;
      yield* writeAt(root, LOCK_FILE, '{"montflow":"1.0.0","artifacts":{},"extra":true}\n');

      const repaired = yield* doctor(root, pkg, [SKILL]);
      Vitest.expect(repaired.healthy).toBe(false);
      Vitest.expect(repaired.configFailure?.code).toBe('doctor.config');
      Vitest.expect(yield* existsAt(root, SKILL.target)).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );
});
