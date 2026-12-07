import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import { EMBEDDED_PAYLOAD } from '../embedded-payload.generated.js';

/** Skills embedded in this package. */
const EMBEDDED_SKILL_PAYLOAD = EMBEDDED_PAYLOAD.skill ?? {};

import * as Doctor from '../index.js';

/**
 * The embedded payload exists so a `--compile`d binary can install and verify
 * skills when the package directory does not exist. Staleness is the dangerous
 * failure: a silently outdated embed would teach an agent rules the verifier no
 * longer enforces. So these tests hold the embed to the files on disk, and prove
 * the fallback works rather than merely existing.
 */

/** Absolute `skills/` directory shipped in this package. */
const packageSkillsDir = Effect.gen(function* () {
  const path = yield* Path.Path;

  return path.resolve(import.meta.dirname, '..', '..', '..', '..', 'skills');
});

/** Read a skill's real files off disk. Inferred: a name→contents map is an open dictionary. */
const readFromDisk = (name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = path.join(yield* packageSkillsDir, name);
    const files: Record<string, string> = {};

    const entries = (yield* fs.readDirectory(dir))
      .filter((file) => !file.startsWith('.'))
      .toSorted();

    for (const entry of entries) {
      files[entry] = yield* fs.readFileString(path.join(dir, entry));
    }

    return files;
  });

/** A throwaway root whose `skills/` does not exist — what a bundle looks like. */
const bareRoot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-skills-bundle-' });

  return { root, skills: path.join(root, 'skills') };
});

Vitest.describe('embedded skill payload', () => {
  Vitest.it('embeds exactly the skills doctor installs', () => {
    Vitest.expect(Object.keys(EMBEDDED_SKILL_PAYLOAD).toSorted()).toStrictEqual(
      [...Doctor.SKILL_NAMES].toSorted(),
    );
  });

  Vitest.it.effect.each(Doctor.SKILL_NAMES)('%s: the embed matches skills/ byte for byte', (name) =>
    Effect.gen(function* () {
      Vitest.expect(EMBEDDED_SKILL_PAYLOAD[name]).toStrictEqual(yield* readFromDisk(name));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.each(Doctor.SKILL_NAMES)('%s: the embed carries a SKILL.md', (name) => {
    Vitest.expect(EMBEDDED_SKILL_PAYLOAD[name]?.['SKILL.md']).toBeDefined();
  });
});

Vitest.describe('Doctor.readPayload', () => {
  Vitest.it.effect('prefers the package directory when it is readable', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const name = Doctor.SKILL_NAMES[0];
      const resolved = yield* Doctor.readPayload(fs, path, name, yield* packageSkillsDir);
      Vitest.expect(resolved?.origin).toBe('package');
      Vitest.expect(resolved?.files).toStrictEqual(yield* readFromDisk(name));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('falls back to the embed when the package directory is absent', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { skills } = yield* bareRoot;
      const name = Doctor.SKILL_NAMES[0];
      const resolved = yield* Doctor.readPayload(fs, path, name, skills);
      Vitest.expect(resolved?.origin).toBe('embedded');
      Vitest.expect(resolved?.source).toBe('embedded in this build');
      Vitest.expect(resolved?.files).toStrictEqual(EMBEDDED_SKILL_PAYLOAD[name]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('returns undefined for a skill neither source knows', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { skills } = yield* bareRoot;
      Vitest.expect(yield* Doctor.readPayload(fs, path, 'nope', skills)).toBeUndefined();
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

Vitest.describe('a skills tree installed from the embed', () => {
  Vitest.it.effect('repairs a file edited by hand', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root } = yield* bareRoot;
      const name = Doctor.SKILL_NAMES[0];
      const dir = path.join(root, '.agents', 'skills', name);
      yield* fs.makeDirectory(dir, { recursive: true });

      for (const [file, text] of Object.entries(EMBEDDED_SKILL_PAYLOAD[name] ?? {})) {
        yield* fs.writeFileString(path.join(dir, file), text);
      }

      yield* fs.writeFileString(path.join(dir, 'SKILL.md'), 'edited by hand\n');

      const check = yield* Doctor.runDoctor(root, { check: true });
      Vitest.expect(check.healthy).toBe(false);
      const repaired = yield* Doctor.runDoctor(root);
      Vitest.expect(repaired.healthy).toBe(true);
      Vitest.expect(yield* fs.readFileString(path.join(dir, 'SKILL.md'))).toBe(
        EMBEDDED_SKILL_PAYLOAD[name]?.['SKILL.md'],
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
