import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Path } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { type DoctorResult, PRINCIPLE_NAMES, runDoctor } from '../index.js';

/**
 * The principles doctor owns the shipped principles and nothing else:
 * workspace-only principles stay user data, and `--check` writes nothing.
 */

const freshRoot = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem;

  return yield* fs.makeTempDirectory({ prefix: 'mf-mode-principles-doctor-' });
});

const principleDir = Effect.fnUntraced(function* (root: string, name: string) {
  const path = yield* Path.Path;

  return path.join(root, '.agents', '@montflow', 'principles', name);
});

const cleanup = Effect.fnUntraced(function* (root: string) {
  const fs = yield* FileSystem;

  yield* fs.remove(root, { recursive: true, force: true });
});

Vitest.describe('principles doctor', () => {
  Vitest.it('ships at least one principle', () => {
    Vitest.expect(PRINCIPLE_NAMES).toContain('fix-root-causes');
  });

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

    Vitest.it('installs every shipped principle and is then healthy', () => {
      Vitest.expect(first?.healthy).toBe(true);
      Vitest.expect(first?.status).toBe('installed');
      Vitest.expect(
        first?.installs.filter((entry) => entry.kind === 'principle').map((entry) => entry.name),
      ).toStrictEqual([...PRINCIPLE_NAMES]);
    });

    Vitest.it.effect('writes a PRINCIPLE.md for every shipped principle', () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;

        for (const name of PRINCIPLE_NAMES) {
          const dir = yield* principleDir(root, name);
          Vitest.expect(yield* fs.exists(path.join(dir, 'PRINCIPLE.md'))).toBe(true);
        }
      }).pipe(Effect.provide(NodeServices.layer)),
    );

    Vitest.it.effect('then reports ok in check mode', () =>
      Effect.gen(function* () {
        const second = yield* runDoctor(root, { check: true });
        Vitest.expect(second.healthy).toBe(true);
        Vitest.expect(second.status).toBe('ok');
      }),
    );
  });

  Vitest.it.effect('check mode reports missing principles and writes nothing', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const root = yield* freshRoot();
      const checked = yield* runDoctor(root, { check: true });
      Vitest.expect(checked.healthy).toBe(false);
      Vitest.expect(checked.status).toBe('drifted');
      Vitest.expect(
        checked.installs
          .filter((entry) => entry.kind === 'principle')
          .every((entry) => entry.status === 'missing'),
      ).toBe(true);
      Vitest.expect(yield* fs.exists(path.join(root, '.agents'))).toBe(false);
      yield* cleanup(root);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('reports a stale principle and repairs it', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const root = yield* freshRoot();
      yield* runDoctor(root);
      const name = PRINCIPLE_NAMES[0];

      if (name === undefined) return Vitest.expect.fail('expected a shipped principle');
      const file = path.join(yield* principleDir(root, name), 'PRINCIPLE.md');
      const good = yield* fs.readFileString(file);
      yield* fs.writeFileString(file, 'hand edited\n');
      const checked = yield* runDoctor(root, { check: true });
      Vitest.expect(
        checked.installs
          .filter((entry) => entry.kind === 'principle')
          .find((entry) => entry.name === name)?.status,
      ).toBe('stale');
      Vitest.expect(yield* fs.readFileString(file)).toBe('hand edited\n');
      const repaired = yield* runDoctor(root);
      Vitest.expect(repaired.healthy).toBe(true);
      Vitest.expect(yield* fs.readFileString(file)).toBe(good);
      yield* cleanup(root);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('leaves a workspace-only principle untouched', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const root = yield* freshRoot();
      yield* runDoctor(root);
      const extra = yield* principleDir(root, 'workspace-only');
      yield* fs.makeDirectory(extra, { recursive: true });
      yield* fs.writeFileString(path.join(extra, 'PRINCIPLE.md'), 'mine\n');
      const checked = yield* runDoctor(root, { check: true });
      Vitest.expect(checked.healthy).toBe(true);
      yield* runDoctor(root);
      Vitest.expect(yield* fs.readFileString(path.join(extra, 'PRINCIPLE.md'))).toBe('mine\n');
      yield* cleanup(root);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
