import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Path } from 'effect';
import { FileSystem } from 'effect/FileSystem';

/**
 * The two profile-authoring skills are workspace-only — no package payload
 * ships them — so nothing else would catch a regression to hand verification.
 * Guard the CLI-first contract here: both must discover skills with
 * `mf-skills list` and run `mf-profiles verify <name>` before judging what the
 * verifier cannot.
 */

/** The workspace `.agents/skills` folder, resolved from this test file. */
const skillsDir = Effect.gen(function* () {
  const path = yield* Path.Path;
  const here = yield* path.fromFileUrl(new URL(import.meta.url));

  return path.resolve(path.dirname(here), '..', '..', '..', '..', '..', '..', '.agents', 'skills');
});

/** Reads one skill's `SKILL.md` from the workspace skills folder. */
const read = Effect.fnUntraced(function* (name: string) {
  const fs = yield* FileSystem;
  const path = yield* Path.Path;
  const dir = yield* skillsDir;

  return yield* fs.readFileString(path.join(dir, name, 'SKILL.md'), 'utf8');
});

const SKILL_NAMES = ['mf-profiles-create', 'mf-profiles-modify'] as const;

Vitest.describe('profile authoring skills', () => {
  Vitest.it.effect.each(SKILL_NAMES)('%s: discovers skills with mf-skills list', (name) =>
    Effect.gen(function* () {
      Vitest.expect(yield* read(name)).toContain('mf-skills list');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect.each(SKILL_NAMES)(
    '%s: runs mf-profiles verify as the mechanical check',
    (name) =>
      Effect.gen(function* () {
        const text = yield* read(name);
        Vitest.expect(text).toContain('mf-profiles verify <name>');
        Vitest.expect(text).toContain('bun run --cwd packages/mf-profiles cli verify');
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('keeps the subjective checklist beside the mechanical check', () =>
    Effect.gen(function* () {
      // The verifier cannot judge the instructions or the checklist quality, so
      // each skill keeps its own judgement step after the CLI gate.
      Vitest.expect(yield* read('mf-profiles-create')).toContain('## Review Checklist');
      Vitest.expect(yield* read('mf-profiles-modify')).toContain('GATES.md');
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
