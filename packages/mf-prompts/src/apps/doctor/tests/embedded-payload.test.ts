import { NodeFileSystem, NodePath } from '@effect/platform-node';
import { Effect, FileSystem, Layer, Path } from 'effect';
import * as Vitest from '@effect/vitest';
import * as Doctor from '../index.js';
import { EMBEDDED_PAYLOAD } from '../embedded-payload.generated.js';

/** Skills embedded in this package. */
const EMBEDDED_SKILL_PAYLOAD = EMBEDDED_PAYLOAD.skill ?? {};

/**
 * The embedded payload exists so a `--compile`d binary can install and verify
 * skills when the package directory does not exist. That makes staleness the
 * dangerous failure: a silently outdated embed would teach an agent rules the
 * verifier no longer enforces — precisely what the skills gate exists to
 * prevent. So these tests hold the embed to the files on disk, and prove the
 * fallback works rather than merely existing.
 */

const NodeLive = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

/** The package's `skills/` directory, resolved from this test file. */
const skillsDir = Effect.gen(function* () {
  const path = yield* Path.Path;
  const here = yield* path.fromFileUrl(new URL(import.meta.url));

  return path.resolve(path.dirname(here), '..', '..', '..', '..', 'skills');
});

/** Read a skill's real files off disk. Inferred: a name→contents map is an open dictionary. */
const readFromDisk = Effect.fnUntraced(function* (name: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = path.join(yield* skillsDir, name);
  const files: Record<string, string> = {};

  for (const entry of (yield* fs.readDirectory(dir))
    .filter((file) => !file.startsWith('.'))
    .toSorted()) {
    files[entry] = yield* fs.readFileString(path.join(dir, entry));
  }

  return files;
});

/** A throwaway root whose `skills/` does not exist — what a bundle looks like. */
const bareRoot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-bundle-' });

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
    }).pipe(Effect.provide(NodeLive)),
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
      const resolved = yield* Doctor.readPayload(fs, path, name, yield* skillsDir);
      Vitest.expect(resolved?.origin).toBe('package');
      Vitest.expect(resolved?.files).toStrictEqual(yield* readFromDisk(name));
    }).pipe(Effect.scoped, Effect.provide(NodeLive)),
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
    }).pipe(Effect.scoped, Effect.provide(NodeLive)),
  );

  Vitest.it.effect('returns undefined for a skill neither source knows', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { skills } = yield* bareRoot;
      Vitest.expect(yield* Doctor.readPayload(fs, path, 'nope', skills)).toBeUndefined();
    }).pipe(Effect.scoped, Effect.provide(NodeLive)),
  );
});

Vitest.describe('a skills tree installed from the embed', () => {
  Vitest.it.effect('verifies as current, because it is byte-identical to the embed', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root } = yield* bareRoot;

      for (const name of Doctor.SKILL_NAMES) {
        const dir = path.join(root, '.agents', 'skills', name);
        yield* fs.makeDirectory(dir, { recursive: true });

        for (const [file, text] of Object.entries(EMBEDDED_SKILL_PAYLOAD[name] ?? {})) {
          yield* fs.writeFileString(path.join(dir, file), text);
        }
      }

      const check = yield* Doctor.runDoctor(root, { check: true });
      Vitest.expect(check.healthy).toBe(true);
      Vitest.expect(check.skills.map((skill) => skill.status)).toStrictEqual(
        Doctor.SKILL_NAMES.map(() => 'ok'),
      );
    }).pipe(Effect.scoped, Effect.provide(NodeLive)),
  );

  Vitest.it.effect('is repaired when a file is edited', () =>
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
    }).pipe(Effect.scoped, Effect.provide(NodeLive)),
  );
});
