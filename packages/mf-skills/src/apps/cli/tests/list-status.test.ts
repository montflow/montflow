import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import * as SkillStore from '../../../modules/skill-store/index.js';
import * as Engines from '../engines.apps.module.js';
import * as Renderers from '../renderers.apps.module.js';

/** A body in the conventional three-section layout. */
const BODY = '# When To Use\n\ndemo.\n\n# Pipeline\n\n1. do it.\n\n# Reference\n\n- none.\n';

/** Seed one verifying montflow skill and one that decodes but fails verification. */
const seed = (root: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    yield* Engines.create(
      { cwd: root },
      {
        name: 'mf-good',
        description: 'A skill that verifies clean.',
        body: BODY,
        author: undefined,
        version: undefined,
        license: undefined,
        groups: [],
        dependencies: [],
      },
    );
    const dir = path.join(root, '.agents', 'skills', 'mf-bad');
    yield* fs.makeDirectory(dir, { recursive: true });
    yield* fs.writeFileString(
      path.join(dir, 'SKILL.md'),
      '---\nname: mf-bad\ndescription: A skill missing the required sections.\n---\n\nno sections here\n',
    );
  });

/** Runs `run` against a seeded, fresh workspace root removed when the effect ends. */
const withRoot = <A>(run: (root: string) => Effect.Effect<A, string, SkillStore.StoreServices>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-skills-list-' });
    yield* seed(root);

    return yield* run(root);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

Vitest.describe('Engines.list status filter', () => {
  Vitest.it.effect('returns every skill when no status is given', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        const skills = yield* Engines.list({ cwd: root });
        Vitest.expect(skills.map((skill) => skill.id)).toStrictEqual(['mf-bad', 'mf-good']);
      }),
    ),
  );

  Vitest.it.effect('--status valid keeps only skills that verify', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        const skills = yield* Engines.list({ cwd: root }, { status: 'valid' });
        Vitest.expect(skills.map((skill) => skill.id)).toStrictEqual(['mf-good']);
      }),
    ),
  );

  Vitest.it.effect('--status invalid keeps only skills that fail verification', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        const skills = yield* Engines.list({ cwd: root }, { status: 'invalid' });
        Vitest.expect(skills.map((skill) => skill.id)).toStrictEqual(['mf-bad']);
      }),
    ),
  );
});

Vitest.describe('Engines.resolveListStatus runtime', () => {
  Vitest.it('treats an absent or empty value as no filter', () => {
    Vitest.expect(Engines.resolveListStatus(undefined).pipe(Effect.runSync)).toBeUndefined();
    Vitest.expect(Engines.resolveListStatus('').pipe(Effect.runSync)).toBeUndefined();
  });

  Vitest.it('accepts the two verification states', () => {
    Vitest.expect(Engines.resolveListStatus('valid').pipe(Effect.runSync)).toBe('valid');
    Vitest.expect(Engines.resolveListStatus('invalid').pipe(Effect.runSync)).toBe('invalid');
  });

  Vitest.it.effect('rejects an unknown status, naming the accepted values', () =>
    Effect.gen(function* () {
      const error = yield* Engines.resolveListStatus('bogus').pipe(Effect.flip);
      Vitest.expect(error).toContain("Unknown status 'bogus'");
      Vitest.expect(error).toContain('valid, invalid');
    }),
  );
});

Vitest.describe('Renderers.list empty messages', () => {
  Vitest.it('names the filter when nothing matches', () => {
    Vitest.expect(Renderers.list([], { status: 'valid' })).toBe("No skills with status 'valid'.");
  });
});
