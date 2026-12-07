import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Path } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { type DoctorResult, PLAYBOOK_NAMES, runDoctor } from '../index.js';

/**
 * The playbooks doctor owns the shipped playbooks and nothing else:
 * workspace-only playbooks stay user data, and `--check` writes nothing.
 */

const freshRoot = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem;

  return yield* fs.makeTempDirectory({ prefix: 'mf-mode-playbooks-doctor-' });
});

const playbookDir = Effect.fnUntraced(function* (root: string, name: string) {
  const path = yield* Path.Path;

  return path.join(root, '.agents', '@montflow', 'playbooks', name);
});

const cleanup = Effect.fnUntraced(function* (root: string) {
  const fs = yield* FileSystem;

  yield* fs.remove(root, { recursive: true, force: true });
});

Vitest.describe('playbooks doctor', () => {
  Vitest.it('ships at least one playbook', () => {
    Vitest.expect(PLAYBOOK_NAMES).toContain('opening-a-pr');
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

    Vitest.it('installs every shipped playbook and is then healthy', () => {
      Vitest.expect(first?.healthy).toBe(true);
      Vitest.expect(first?.status).toBe('installed');
      Vitest.expect(
        first?.installs.filter((entry) => entry.kind === 'playbook').map((entry) => entry.name),
      ).toStrictEqual([...PLAYBOOK_NAMES]);
    });

    Vitest.it.effect('writes a PLAYBOOK.md for every shipped playbook', () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;

        for (const name of PLAYBOOK_NAMES) {
          const dir = yield* playbookDir(root, name);
          Vitest.expect(yield* fs.exists(path.join(dir, 'PLAYBOOK.md'))).toBe(true);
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

  Vitest.it.effect('check mode reports missing playbooks and writes nothing', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const root = yield* freshRoot();
      const checked = yield* runDoctor(root, { check: true });
      Vitest.expect(checked.healthy).toBe(false);
      Vitest.expect(checked.status).toBe('drifted');
      Vitest.expect(
        checked.installs
          .filter((entry) => entry.kind === 'playbook')
          .every((entry) => entry.status === 'missing'),
      ).toBe(true);
      Vitest.expect(yield* fs.exists(path.join(root, '.agents'))).toBe(false);
      yield* cleanup(root);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('reports a stale playbook and repairs it', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const root = yield* freshRoot();
      yield* runDoctor(root);
      const name = PLAYBOOK_NAMES[0];

      if (name === undefined) return Vitest.expect.fail('expected a shipped playbook');
      const file = path.join(yield* playbookDir(root, name), 'PLAYBOOK.md');
      const good = yield* fs.readFileString(file);
      yield* fs.writeFileString(file, 'hand edited\n');
      const checked = yield* runDoctor(root, { check: true });
      Vitest.expect(
        checked.installs
          .filter((entry) => entry.kind === 'playbook')
          .find((entry) => entry.name === name)?.status,
      ).toBe('stale');
      Vitest.expect(yield* fs.readFileString(file)).toBe('hand edited\n');
      const repaired = yield* runDoctor(root);
      Vitest.expect(repaired.healthy).toBe(true);
      Vitest.expect(yield* fs.readFileString(file)).toBe(good);
      yield* cleanup(root);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('leaves a workspace-only playbook untouched', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const root = yield* freshRoot();
      yield* runDoctor(root);
      const extra = yield* playbookDir(root, 'workspace-only');
      yield* fs.makeDirectory(extra, { recursive: true });
      yield* fs.writeFileString(path.join(extra, 'PLAYBOOK.md'), 'mine\n');
      const checked = yield* runDoctor(root, { check: true });
      Vitest.expect(checked.healthy).toBe(true);
      yield* runDoctor(root);
      Vitest.expect(yield* fs.readFileString(path.join(extra, 'PLAYBOOK.md'))).toBe('mine\n');
      yield* cleanup(root);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
