import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import * as Skill from '../../../modules/skill/index.js';

/**
 * The skills this package ships, mirrored into `.agents/skills/` by `doctor`.
 * They are the only place the package tells an agent how to author a skill, so
 * they are worth mechanical guards: they must satisfy the same verifier the CLI
 * exposes, and the repo mirror must not drift from the package copy.
 */

/** Resolve `segments` against the directory of this test file. */
const fromHere = (...segments: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;

    return path.resolve(import.meta.dirname, ...segments);
  });

const PACKAGE_SKILLS_DIR = fromHere('..', '..', '..', '..', 'skills');

const INSTALLED_SKILLS_DIR = fromHere('..', '..', '..', '..', '..', '..', '.agents', 'skills');

/** Every skill this package ships. */
const SKILL_NAMES = ['mf-skills-create', 'mf-skills-modify', 'mf-skills-sync'] as const;

const read = (dir: Effect.Effect<string, never, Path.Path>, name: string, file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    return yield* fs.readFileString(path.resolve(yield* dir, name, file));
  });

/** Workspace-only discovery skills: no package payload ships them. */
const WORKSPACE_DISCOVERY_SKILLS = ['finding-skills', 'executing-skills'] as const;

Vitest.describe('packaged skills', () => {
  Vitest.it.effect('ships exactly the skills doctor installs', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      Vitest.expect((yield* fs.readDirectory(yield* PACKAGE_SKILLS_DIR)).toSorted()).toStrictEqual([
        ...SKILL_NAMES,
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect.each(SKILL_NAMES)('%s: passes its own verifier', (name) =>
    Effect.gen(function* () {
      Vitest.expect(
        Skill.verifySkillFile(name, yield* read(PACKAGE_SKILLS_DIR, name, 'SKILL.md')),
      ).toStrictEqual({ valid: true, issues: [] });
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect.each(SKILL_NAMES)('%s: the repo mirror is byte-identical', (name) =>
    Effect.gen(function* () {
      for (const file of ['SKILL.md', 'CHANGELOG.md']) {
        Vitest.expect(yield* read(INSTALLED_SKILLS_DIR, name, file)).toBe(
          yield* read(PACKAGE_SKILLS_DIR, name, file),
        );
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect.each(SKILL_NAMES)(
    '%s: frontmatter version is the newest changelog entry',
    (name) =>
      Effect.gen(function* () {
        const markdown = yield* read(PACKAGE_SKILLS_DIR, name, 'SKILL.md');
        const version = /^version: (\S+)$/mu.exec(markdown)?.[1];
        Vitest.expect(version).toBeDefined();
        const changelog = yield* read(PACKAGE_SKILLS_DIR, name, 'CHANGELOG.md');
        const newest = /^## \[(\S+)\]/mu.exec(changelog)?.[1];
        Vitest.expect(version).toBe(newest);
      }).pipe(Effect.provide(NodeServices.layer)),
  );
});

Vitest.describe('workspace discovery skills', () => {
  // These skills have no package payload, but they are the entry point every
  // other skill relies on. They must ask the CLI first and name the Glob/Grep
  // fallback explicitly, so a missing binary is a stated degradation rather
  // than a silent return to a hand scan.
  Vitest.it.effect.each(WORKSPACE_DISCOVERY_SKILLS)('%s: tries mf-skills list first', (name) =>
    Effect.gen(function* () {
      const markdown = yield* read(INSTALLED_SKILLS_DIR, name, 'SKILL.md');
      Vitest.expect(markdown).toContain('mf-skills list');
      Vitest.expect(markdown).toContain('bun run --cwd packages/mf-skills cli list');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect.each(WORKSPACE_DISCOVERY_SKILLS)('%s: states the Glob/Grep fallback', (name) =>
    Effect.gen(function* () {
      const markdown = yield* read(INSTALLED_SKILLS_DIR, name, 'SKILL.md');
      Vitest.expect(markdown).toMatch(/fallback/iu);
      Vitest.expect(markdown).toMatch(/Glob\/Grep|Glob and Grep/u);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
