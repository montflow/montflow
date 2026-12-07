import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import * as Doctor from '../index.js';

/** A throwaway repo root, removed when the test's scope closes. */
const freshRoot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.makeTempDirectoryScoped({ prefix: 'mf-skills-doctor-' });
});

/** Overwrite the installed copy of a skill, creating it if absent. */
const install = (root: string, name: string, body: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = path.join(root, '.agents', 'skills', name);
    yield* fs.makeDirectory(dir, { recursive: true });
    yield* fs.writeFileString(path.join(dir, 'SKILL.md'), body);
  });

/** Contents of an installed skill file, or undefined when absent. */
const readInstalled = (root: string, name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    return yield* fs
      .readFileString(path.join(root, '.agents', 'skills', name, 'SKILL.md'))
      .pipe(Effect.orElseSucceed((): string | undefined => undefined));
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
    }).pipe(Effect.provide(NodeServices.layer)),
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
    }).pipe(Effect.provide(NodeServices.layer)),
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
    }).pipe(Effect.provide(NodeServices.layer)),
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
      Vitest.expect(yield* readInstalled(root, name)).toBe('drifted\n');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('check mode reports a missing skill as unhealthy', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      const checked = yield* Doctor.runDoctor(root, { check: true });
      Vitest.expect(checked.healthy).toBe(false);
      Vitest.expect(checked.skills.every((skill) => skill.status === 'missing')).toBe(true);
      Vitest.expect(checked.message).toContain('not usable');
      Vitest.expect(checked.message).toContain('/mf-skills doctor');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('names the caller the fix line came from', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;

      const checked = yield* Doctor.runDoctor(root, {
        check: true,
        invocation: 'mf-skills doctor',
      });

      Vitest.expect(checked.message).toContain('Run: mf-skills doctor');
      Vitest.expect(checked.message).not.toContain('Run: /mf-skills doctor');
    }).pipe(Effect.provide(NodeServices.layer)),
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
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
