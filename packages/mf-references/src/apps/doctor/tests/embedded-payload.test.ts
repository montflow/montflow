import { NodeServices } from '@effect/platform-node';
import { Skill } from '@montflow/skills';
import { Effect, FileSystem, Path } from 'effect';
import * as Vitest from '@effect/vitest';
import * as Doctor from '../index.js';
import { EMBEDDED_PAYLOAD } from '../embedded-payload.generated.js';
import { mkdirp, realLive, writeText } from '../../cli/tests/fixtures.js';

/** Skills embedded in this package. */
const EMBEDDED_SKILL_PAYLOAD = EMBEDDED_PAYLOAD.skill ?? {};

/**
 * The embedded payload exists so a `--compile`d binary can install and verify
 * skills when the package directory does not exist. Staleness is the dangerous
 * failure: a silently outdated embed would teach an agent rules the verifier no
 * longer enforces. These tests hold the embed to the files on disk, and hold
 * both skills to the same standard verifier `mf-skills` exposes.
 */

const nodeLive = NodeServices.layer;

/** The package's shipped `skills/` directory, from this test file's location. */
const skillsDirOf = Effect.gen(function* () {
  const path = yield* Path.Path;

  return yield* path.fromFileUrl(new URL('../../../../skills', import.meta.url));
});

/** Read a skill's real files off disk. Inferred: a name→contents map is an open dictionary. */
const readFromDisk = (name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = path.join(yield* skillsDirOf, name);
    const files: Record<string, string> = {};

    const entries = (yield* fs.readDirectory(dir))
      .filter((file) => !file.startsWith('.'))
      .toSorted();

    for (const entry of entries) {
      files[entry] = yield* fs.readFileString(path.join(dir, entry), 'utf8');
    }

    return files;
  });

/** A throwaway root whose `skills/` does not exist — what a bundle looks like. */
const bareRoot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = yield* fs.makeTempDirectory({ prefix: 'mf-references-bundle-' });

  return { root, skills: path.join(root, 'skills') };
});

const drop = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.remove(dir, { recursive: true, force: true });
  });

const setMode = (path: string, mode: number) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.chmod(path, mode);
  });

const field = (markdown: string, name: string): string | undefined =>
  new RegExp(`^${name}: (\\S+)$`, 'mu').exec(markdown)?.[1];

Vitest.describe('embedded reference skill payload', () => {
  Vitest.it('embeds exactly the skills doctor installs', () => {
    Vitest.expect(Object.keys(EMBEDDED_SKILL_PAYLOAD).toSorted()).toStrictEqual(
      [...Doctor.SKILL_NAMES].toSorted(),
    );
  });

  Vitest.it.effect.each(Doctor.SKILL_NAMES)('%s: the embed matches skills/ byte for byte', (name) =>
    Effect.gen(function* () {
      Vitest.expect(EMBEDDED_SKILL_PAYLOAD[name]).toStrictEqual(yield* readFromDisk(name));
    }).pipe(Effect.provide(nodeLive)),
  );

  Vitest.it.each(Doctor.SKILL_NAMES)('%s: the embed carries a SKILL.md', (name) => {
    Vitest.expect(EMBEDDED_SKILL_PAYLOAD[name]?.['SKILL.md']).toBeDefined();
  });

  Vitest.it.effect.each(Doctor.SKILL_NAMES)(
    '%s: passes the full montflow standard verifier',
    (name) =>
      Effect.gen(function* () {
        const files = yield* readFromDisk(name);
        const result = Skill.verifyStandardSkillFile(name, files['SKILL.md'] ?? '');
        Vitest.expect(result).toStrictEqual({ valid: true, issues: [] });
      }).pipe(Effect.provide(nodeLive)),
  );

  Vitest.it.effect.each(Doctor.SKILL_NAMES)(
    '%s: frontmatter version is the newest changelog entry',
    (name) =>
      Effect.gen(function* () {
        const files = yield* readFromDisk(name);
        const version = field(files['SKILL.md'] ?? '', 'version');
        Vitest.expect(version).toBeDefined();
        const newest = /^## \[(\S+)\]/mu.exec(files['CHANGELOG.md'] ?? '')?.[1];
        Vitest.expect(version).toBe(newest);
      }).pipe(Effect.provide(nodeLive)),
  );
});

Vitest.describe('packaged skill contract', () => {
  Vitest.it.effect.each(Doctor.SKILL_NAMES)('%s: calls the CLI on both surfaces', (name) =>
    Effect.gen(function* () {
      const skill = (yield* readFromDisk(name))['SKILL.md'] ?? '';
      Vitest.expect(skill).toContain('mf-references');
      Vitest.expect(skill).toContain('/mf-references');
    }).pipe(Effect.provide(nodeLive)),
  );

  Vitest.it.effect.each(Doctor.SKILL_NAMES)('%s: carries no registry table', (name) =>
    Effect.gen(function* () {
      const skill = (yield* readFromDisk(name))['SKILL.md'] ?? '';
      Vitest.expect(skill).not.toMatch(/^\s*\|/mu);
    }).pipe(Effect.provide(nodeLive)),
  );

  Vitest.it.effect('the add skill documents that a registered reference routes to update', () =>
    Effect.gen(function* () {
      const skill = (yield* readFromDisk('mf-references-add'))['SKILL.md'] ?? '';
      Vitest.expect(skill).toContain('routed add -> update');
      Vitest.expect(skill).toContain('notice, not a completed add');
      Vitest.expect(skill).toContain('exit 0');
    }).pipe(Effect.provide(nodeLive)),
  );
});

Vitest.describe('Doctor.readPayload', () => {
  Vitest.it.effect('prefers the package directory when it is readable', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const name = Doctor.SKILL_NAMES[0];
      const resolved = yield* Doctor.readPayload(fs, path, name, yield* skillsDirOf);
      Vitest.expect(resolved?.origin).toBe('package');
      Vitest.expect(resolved?.files).toStrictEqual(yield* readFromDisk(name));
    }).pipe(Effect.provide(nodeLive)),
  );

  Vitest.it.effect('falls back to the embed when the package directory is absent', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root, skills } = yield* bareRoot;
      const name = Doctor.SKILL_NAMES[0];
      const resolved = yield* Doctor.readPayload(fs, path, name, skills);
      Vitest.expect(resolved?.origin).toBe('embedded');
      Vitest.expect(resolved?.files).toStrictEqual(EMBEDDED_SKILL_PAYLOAD[name]);
      yield* drop(root);
    }).pipe(Effect.provide(nodeLive)),
  );

  Vitest.it.effect('returns undefined for a skill neither source knows', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const { root, skills } = yield* bareRoot;
      Vitest.expect(yield* Doctor.readPayload(fs, path, 'nope', skills)).toBeUndefined();
      yield* drop(root);
    }).pipe(Effect.provide(nodeLive)),
  );
});

Vitest.describe('Doctor.verifyPackagedSkills', () => {
  Vitest.it.effect('fails on a committed tree missing one skill instead of using the embed', () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, skills } = yield* bareRoot;
      const [missing, present] = Doctor.SKILL_NAMES;
      yield* mkdirp(path.join(skills, present));

      for (const [file, text] of Object.entries(EMBEDDED_SKILL_PAYLOAD[present] ?? {})) {
        yield* writeText(path.join(skills, present, file), text);
      }

      const reports = yield* Doctor.verifyPackagedSkills({ skillsDir: skills });
      const block = reports.find((entry) => entry.path.includes(missing));
      Vitest.expect(block?.valid).toBe(false);
      Vitest.expect(block?.issues.map((issue) => issue.message).join(' ')).toContain(
        'is missing from',
      );
      yield* drop(root);
    }).pipe(Effect.provide(nodeLive)),
  );

  Vitest.it.effect('fails on a committed skill directory with no SKILL.md', () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, skills } = yield* bareRoot;
      const [empty] = Doctor.SKILL_NAMES;
      yield* mkdirp(path.join(skills, empty));
      const reports = yield* Doctor.verifyPackagedSkills({ skillsDir: skills });
      const block = reports.find((entry) => entry.path.includes(empty));
      Vitest.expect(block?.valid).toBe(false);
      Vitest.expect(block?.issues.map((issue) => issue.message).join(' ')).toContain(
        'has no SKILL.md',
      );
      yield* drop(root);
    }).pipe(Effect.provide(nodeLive)),
  );

  Vitest.it.effect('names a subdirectory entry instead of blaming SKILL.md', () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, skills } = yield* bareRoot;
      const [name] = Doctor.SKILL_NAMES;
      yield* mkdirp(path.join(skills, name, 'references'));
      yield* writeText(path.join(skills, name, 'SKILL.md'), '---\nname: X\n---\n');
      const reports = yield* Doctor.verifyPackagedSkills({ skillsDir: skills });
      const block = reports.find((entry) => entry.path.includes(name));
      const messages = block?.issues.map((issue) => issue.message).join(' ') ?? '';
      Vitest.expect(messages).toContain(`contains 'references', which is not a regular file`);
      Vitest.expect(messages).not.toContain('has no SKILL.md');
      yield* drop(root);
    }).pipe(Effect.provide(nodeLive)),
  );

  Vitest.it.effect('reports an unreadable skill directory instead of a missing SKILL.md', () =>
    Effect.gen(function* () {
      if (process.platform === 'win32' || process.getuid?.() === 0) return;
      const path = yield* Path.Path;
      const { root, skills } = yield* bareRoot;
      const [name] = Doctor.SKILL_NAMES;
      const dir = path.join(skills, name);
      yield* mkdirp(dir);
      yield* writeText(path.join(dir, 'SKILL.md'), '---\nname: X\n---\n');
      yield* setMode(dir, 0o000);
      const reports = yield* Doctor.verifyPackagedSkills({ skillsDir: skills });
      yield* setMode(dir, 0o755);
      const block = reports.find((entry) => entry.path.includes(name));
      Vitest.expect(block?.issues.map((issue) => issue.message).join(' ')).toContain(
        'cannot be read',
      );
      yield* drop(root);
    }).pipe(Effect.provide(nodeLive)),
  );

  Vitest.it.effect('reports a non-directory skill path instead of an unreadable directory', () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root, skills } = yield* bareRoot;
      const [name] = Doctor.SKILL_NAMES;
      yield* mkdirp(skills);
      yield* writeText(path.join(skills, name), 'not a directory\n');
      const reports = yield* Doctor.verifyPackagedSkills({ skillsDir: skills });
      const block = reports.find((entry) => entry.path.includes(name));
      Vitest.expect(block?.issues.map((issue) => issue.message).join(' ')).toContain(
        'is not a directory',
      );
      yield* drop(root);
    }).pipe(Effect.provide(nodeLive)),
  );

  Vitest.it.effect('reports an unreadable file inside a skill', () =>
    Effect.gen(function* () {
      if (process.platform === 'win32' || process.getuid?.() === 0) return;
      const path = yield* Path.Path;
      const { root, skills } = yield* bareRoot;
      const [name] = Doctor.SKILL_NAMES;
      const dir = path.join(skills, name);
      yield* mkdirp(dir);
      yield* writeText(path.join(dir, 'SKILL.md'), '---\nname: X\n---\n');
      yield* writeText(path.join(dir, 'CHANGELOG.md'), '# changelog\n');
      yield* setMode(path.join(dir, 'CHANGELOG.md'), 0o000);
      const reports = yield* Doctor.verifyPackagedSkills({ skillsDir: skills });
      yield* setMode(path.join(dir, 'CHANGELOG.md'), 0o644);
      const block = reports.find((entry) => entry.path.includes(name));
      Vitest.expect(block?.issues.map((issue) => issue.message).join(' ')).toContain(
        "has an unreadable 'CHANGELOG.md'",
      );
      yield* drop(root);
    }).pipe(Effect.provide(nodeLive)),
  );

  Vitest.it.effect('reports a non-directory skills root once per skill', () =>
    Effect.gen(function* () {
      const { root, skills } = yield* bareRoot;
      yield* writeText(skills, 'not a directory\n');
      const reports = yield* Doctor.verifyPackagedSkills({ skillsDir: skills });
      const messages = reports.flatMap((entry) => entry.issues.map((issue) => issue.message));
      Vitest.expect(messages).toHaveLength(Doctor.SKILL_NAMES.length);

      for (const message of messages) {
        Vitest.expect(message).toContain(`path '${skills}' is not a directory`);
        Vitest.expect(message).not.toContain('is missing from');
      }

      yield* drop(root);
    }).pipe(Effect.provide(nodeLive)),
  );

  Vitest.it.effect('reports an unreadable skills root instead of missing skills', () =>
    Effect.gen(function* () {
      if (process.platform === 'win32' || process.getuid?.() === 0) return;
      const { root, skills } = yield* bareRoot;
      yield* mkdirp(skills);
      yield* setMode(skills, 0o000);
      const reports = yield* Doctor.verifyPackagedSkills({ skillsDir: skills });
      yield* setMode(skills, 0o755);
      const messages = reports.flatMap((entry) => entry.issues.map((issue) => issue.message));

      for (const message of messages) {
        Vitest.expect(message).toContain(`directory '${skills}' cannot be read`);
        Vitest.expect(message).not.toContain('is missing from');
      }

      yield* drop(root);
    }).pipe(Effect.provide(nodeLive)),
  );
});

Vitest.describe('a skills tree installed from the embed', () => {
  Vitest.it.effect('reports as current because it is byte-identical to the embed', () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { root } = yield* bareRoot;

      for (const name of Doctor.SKILL_NAMES) {
        const dir = path.join(root, '.agents', 'skills', name);
        yield* mkdirp(dir);

        for (const [file, text] of Object.entries(EMBEDDED_SKILL_PAYLOAD[name] ?? {})) {
          yield* writeText(path.join(dir, file), text);
        }
      }

      const checked = yield* Doctor.runDoctor(root, { check: true });

      const skills = checked.checks.filter(
        (entry) => entry.name === 'skills-installed' || entry.name === 'skills-current',
      );

      Vitest.expect(skills.map((entry) => entry.status)).toStrictEqual(['ok', 'ok']);
      yield* drop(root);
    }).pipe(Effect.provide(realLive)),
  );
});
