import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Path } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { type DoctorResult, PROFILE_NAMES, SKILL_NAMES, runDoctor } from '../index.js';

/**
 * The mode doctor owns the shipped mf-mode skills and profiles and nothing
 * else: other skills stay user data, nested skill files install, and
 * `--check` writes nothing.
 */

const freshRoot = Effect.fnUntraced(function* (prefix = 'mf-mode-doctor-') {
  const fs = yield* FileSystem;

  return yield* fs.makeTempDirectory({ prefix });
});

const cleanup = Effect.fnUntraced(function* (root: string) {
  const fs = yield* FileSystem;

  yield* fs.remove(root, { recursive: true, force: true });
});

Vitest.describe('mode doctor', () => {
  Vitest.it('ships the mf-mode skills and profiles', () => {
    Vitest.expect(SKILL_NAMES).toContain('mf-mode');
    Vitest.expect(
      SKILL_NAMES.every((name) => name === 'mf-mode' || name.startsWith('mf-mode-')),
    ).toBe(true);
    Vitest.expect([...PROFILE_NAMES]).toEqual([
      'mf-mode-comment-sicko',
      'mf-mode-experimentalist',
      'mf-mode-generic-worker',
      'mf-mode-junior-researcher',
      'mf-mode-senior-researcher',
    ]);
  });

  Vitest.it.effect('check mode on a fresh root reports unhealthy and writes nothing', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const root = yield* freshRoot();
      Vitest.expect((yield* runDoctor(root, { check: true })).healthy).toBe(false);
      Vitest.expect(yield* fs.exists(path.join(root, '.agents'))).toBe(false);
      yield* cleanup(root);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.describe('after one install', () => {
    let root = '';
    let first: DoctorResult | undefined;

    Vitest.beforeAll(async () => {
      root = await freshRoot().pipe(Effect.provide(NodeServices.layer), Effect.runPromise);
      first = await runDoctor(root).pipe(Effect.runPromise);
    });

    Vitest.afterAll(async () => {
      await cleanup(root).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);
    });

    Vitest.it('installs and reports healthy', () => {
      Vitest.expect(first?.healthy).toBe(true);
    });

    Vitest.it.effect('installs nested skill files and profiles', () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        Vitest.expect(
          yield* fs.exists(path.join(root, '.agents/skills/mf-mode/references/harnesses.md')),
        ).toBe(true);
        Vitest.expect(
          yield* fs.exists(
            path.join(root, '.agents/@montflow/profiles/mf-mode-generic-worker/PROFILE.md'),
          ),
        ).toBe(true);

        for (const profile of [
          'mf-mode-comment-sicko',
          'mf-mode-experimentalist',
          'mf-mode-junior-researcher',
          'mf-mode-senior-researcher',
        ]) {
          Vitest.expect(
            yield* fs.exists(path.join(root, `.agents/@montflow/profiles/${profile}/PROFILE.md`)),
          ).toBe(true);
        }
      }).pipe(Effect.provide(NodeServices.layer)),
    );

    Vitest.it.effect('then reports ok in check mode', () =>
      Effect.gen(function* () {
        Vitest.expect((yield* runDoctor(root, { check: true })).status).toBe('ok');
      }),
    );
  });

  Vitest.it.effect('repairs a stale nested file and leaves other skills alone', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const root = yield* freshRoot();
      yield* runDoctor(root);
      const nested = path.join(root, '.agents/skills/mf-mode/references/harnesses.md');
      const good = yield* fs.readFileString(nested);
      yield* fs.writeFileString(nested, 'hand edited\n');
      const mine = path.join(root, '.agents/skills/my-skill/SKILL.md');
      yield* fs.makeDirectory(path.dirname(mine), { recursive: true });
      yield* fs.writeFileString(mine, 'mine\n');

      const checked = yield* runDoctor(root, { check: true });
      Vitest.expect(checked.payloads.find((entry) => entry.name === 'mf-mode')?.status).toBe(
        'stale',
      );
      Vitest.expect((yield* runDoctor(root)).healthy).toBe(true);
      Vitest.expect(yield* fs.readFileString(nested)).toBe(good);
      Vitest.expect(yield* fs.readFileString(mine)).toBe('mine\n');
      yield* cleanup(root);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
