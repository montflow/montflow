import { NodeServices } from '@effect/platform-node';
import { Effect, FileSystem, Path } from 'effect';
import * as Vitest from '@effect/vitest';
import * as Doctor from '../index.js';

/** A throwaway repo root, removed when the test's scope closes. */
const freshRoot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.makeTempDirectoryScoped({ prefix: 'mf-prompts-doctor-' });
});

/** A `SkillStatus` for a skill that is not installed. */
const broken = (name: string): Doctor.SkillStatus => ({
  name,
  status: 'missing',
  source: '',
  target: '',
  detail: 'not installed',
});

/** Overwrite the installed copy of a skill, creating it if absent. */
const install = Effect.fnUntraced(function* (root: string, name: string, body: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = path.join(root, '.agents', 'skills', name);
  yield* fs.makeDirectory(dir, { recursive: true });
  yield* fs.writeFileString(path.join(dir, 'SKILL.md'), body);
});

/** Contents of an installed skill file, or undefined when absent. */
const readInstalled = Effect.fnUntraced(function* (root: string, name: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  return yield* fs
    .readFileString(path.join(root, '.agents', 'skills', name, 'SKILL.md'))
    .pipe(Effect.orElseSucceed(() => undefined));
});

Vitest.describe('Doctor.runDoctor', () => {
  Vitest.it.effect('installs every shipped skill into a bare repo', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      const result = yield* Doctor.runDoctor(root);
      Vitest.expect(result.healthy).toBe(true);
      Vitest.expect(result.status).toBe('installed');
      Vitest.expect(result.skills.map((skill) => skill.status)).toStrictEqual(
        Doctor.SKILL_NAMES.map(() => 'installed'),
      );

      for (const name of Doctor.SKILL_NAMES) {
        Vitest.expect(yield* readInstalled(root, name)).toBeDefined();
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('is idempotent: a second run reports everything up to date', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      yield* Doctor.runDoctor(root);
      const second = yield* Doctor.runDoctor(root);
      Vitest.expect(second.status).toBe('present');
      Vitest.expect(second.healthy).toBe(true);
      Vitest.expect(second.skills.every((skill) => skill.status === 'present')).toBe(true);
      Vitest.expect(second.message).toContain('installed and up to date');
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('repairs a stale copy so a drifted skill does not linger', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      yield* Doctor.runDoctor(root);
      const name = Doctor.SKILL_NAMES[0];
      const good = yield* readInstalled(root, name);
      yield* install(root, name, '# edited by hand and now out of date\n');
      const repaired = yield* Doctor.runDoctor(root);
      Vitest.expect(repaired.status).toBe('installed');
      Vitest.expect(repaired.skills.find((skill) => skill.name === name)?.status).toBe('repaired');
      Vitest.expect(yield* readInstalled(root, name)).toBe(good);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('check mode reports staleness without writing', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      yield* Doctor.runDoctor(root);
      const name = Doctor.SKILL_NAMES[0];
      yield* install(root, name, 'drifted\n');
      const checked = yield* Doctor.runDoctor(root, { check: true });
      Vitest.expect(checked.healthy).toBe(false);
      Vitest.expect(checked.status).toBe('drifted');
      Vitest.expect(checked.skills.find((skill) => skill.name === name)?.status).toBe('stale');
      // Untouched: check mode must not repair.
      Vitest.expect(yield* readInstalled(root, name)).toBe('drifted\n');
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('check mode reports a missing skill as unhealthy', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      const checked = yield* Doctor.runDoctor(root, { check: true });
      Vitest.expect(checked.healthy).toBe(false);
      Vitest.expect(checked.skills.every((skill) => skill.status === 'missing')).toBe(true);
      Vitest.expect(checked.message).toContain('not usable');
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('check mode is clean right after a repairing install', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      yield* Doctor.runDoctor(root);
      const checked = yield* Doctor.runDoctor(root, { check: true });
      Vitest.expect(checked.healthy).toBe(true);
      Vitest.expect(checked.status).toBe('ok');
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('keeps an installed copy holding extra files healthy and untouched', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* freshRoot;
      yield* Doctor.runDoctor(root);
      const name = Doctor.SKILL_NAMES[0];
      yield* fs.writeFileString(path.join(root, '.agents', 'skills', name, 'stray.md'), 'x');
      const checked = yield* Doctor.runDoctor(root, { check: true });
      const entry = checked.skills.find((skill) => skill.name === name);
      Vitest.expect(entry?.status).toBe('ok');
      Vitest.expect(entry?.extras).toStrictEqual(['stray.md']);
      Vitest.expect(checked.healthy).toBe(true);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('reinstalls a copy whose payload file was deleted', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* freshRoot;
      yield* Doctor.runDoctor(root);
      const name = Doctor.SKILL_NAMES[1];
      const good = yield* readInstalled(root, name);
      yield* fs.remove(path.join(root, '.agents', 'skills', name, 'CHANGELOG.md'), { force: true });
      const repaired = yield* Doctor.runDoctor(root);
      Vitest.expect(repaired.healthy).toBe(true);
      Vitest.expect(yield* readInstalled(root, name)).toBe(good);
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});

Vitest.describe('Doctor.doctorGateMessage', () => {
  Vitest.it('is two lines naming the problem and the fix', () => {
    const message = Doctor.doctorGateMessage({
      status: 'drifted',
      healthy: false,
      message: '',
      skills: [
        {
          name: 'mf-prompts-execute',
          status: 'stale',
          source: '/pkg/skills/mf-prompts-execute',
          target: '/repo/.agents/skills/mf-prompts-execute',
          detail: 'SKILL.md differs from the packaged version',
        },
      ],
    });

    Vitest.expect(message.split('\n').length).toBe(2);
    Vitest.expect(message).toContain('mf-prompts-execute');
    Vitest.expect(message).toContain('SKILL.md differs');
    Vitest.expect(message).toContain('/mf-prompts doctor');
  });

  Vitest.it('defaults to the slash form, since the slash command has no binary on PATH', () => {
    // The default is for the slash command, registered through
    // `pi.registerCommand`, so the leading slash is the only correct way to
    // name it. The binary overrides this with its bare `mf prompts doctor`.
    const message = Doctor.doctorGateMessage({
      status: 'drifted',
      healthy: false,
      message: '',
      skills: [{ name: 'a', status: 'missing', source: '', target: '', detail: 'not installed' }],
    });

    Vitest.expect(message).toContain('`/mf-prompts doctor`');
    Vitest.expect(message).not.toMatch(/(^|[^/`])mf prompts doctor/u);
  });

  Vitest.it('takes the invocation the caller supplies, slash or bare', () => {
    const result = {
      status: 'drifted',
      healthy: false,
      message: '',
      skills: [{ name: 'a', status: 'missing', source: '', target: '', detail: 'not installed' }],
    } as const;

    Vitest.expect(Doctor.doctorGateMessage(result, 'mf prompts doctor')).toContain(
      '`mf prompts doctor`',
    );
    Vitest.expect(Doctor.doctorGateMessage(result, '/mf-prompts doctor')).toContain(
      '`/mf-prompts doctor`',
    );
  });

  Vitest.it('lists every broken skill', () => {
    const message = Doctor.doctorGateMessage({
      status: 'drifted',
      healthy: false,
      message: '',
      skills: [broken('a'), broken('b')],
    });

    Vitest.expect(message).toContain('a (not installed); b (not installed)');
  });
});
