import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Path } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { PROFILE_NAMES, runDoctor } from '../index.js';

/**
 * The profiles doctor is the last package to gain an installable payload. It
 * owns the six shipped profiles and nothing else: workspace-only profiles stay
 * user data, and `--check` writes nothing.
 */

/** Runs `use` against a fresh temp root that is removed when the effect ends. */
const withRoot = <A, E, R>(use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-profiles-doctor-' });

    return yield* use(root);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const profileDir = (path: Path.Path, root: string, name: string): string =>
  path.join(root, '.agents', '@montflow', 'profiles', name);

Vitest.describe('profiles doctor', () => {
  Vitest.it.effect('installs every shipped profile and is then healthy', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        const first = yield* runDoctor(root);
        Vitest.expect(first.healthy).toBe(true);
        Vitest.expect(first.status).toBe('installed');
        Vitest.expect(first.profiles.map((profile) => profile.name)).toStrictEqual([
          ...PROFILE_NAMES,
        ]);

        for (const name of PROFILE_NAMES) {
          Vitest.expect(
            yield* fs.exists(path.join(profileDir(path, root, name), 'PROFILE.md')),
          ).toBe(true);
        }

        const second = yield* runDoctor(root, { check: true });
        Vitest.expect(second.healthy).toBe(true);
        Vitest.expect(second.status).toBe('ok');
      }),
    ),
  );

  Vitest.it.effect('check mode reports missing profiles and writes nothing', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        const checked = yield* runDoctor(root, { check: true });
        Vitest.expect(checked.healthy).toBe(false);
        Vitest.expect(checked.status).toBe('drifted');
        Vitest.expect(checked.profiles.every((profile) => profile.status === 'missing')).toBe(true);
        Vitest.expect(yield* fs.exists(path.join(root, '.agents'))).toBe(false);
      }),
    ),
  );

  Vitest.it.effect('reports a stale profile and repairs it', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        yield* runDoctor(root);
        const name = PROFILE_NAMES[0];

        if (name === undefined) return Vitest.expect.fail('expected a shipped profile');
        const file = path.join(profileDir(path, root, name), 'PROFILE.md');
        const good = yield* fs.readFileString(file);
        yield* fs.writeFileString(file, 'hand edited\n');
        const checked = yield* runDoctor(root, { check: true });
        Vitest.expect(checked.profiles.find((profile) => profile.name === name)?.status).toBe(
          'stale',
        );
        Vitest.expect(yield* fs.readFileString(file)).toBe('hand edited\n');
        const repaired = yield* runDoctor(root);
        Vitest.expect(repaired.healthy).toBe(true);
        Vitest.expect(yield* fs.readFileString(file)).toBe(good);
      }),
    ),
  );

  Vitest.it.effect('reports a missing shipped file as mismatched and restores it', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        yield* runDoctor(root);
        const name = PROFILE_NAMES[0];

        if (name === undefined) return Vitest.expect.fail('expected a shipped profile');
        const file = path.join(profileDir(path, root, name), 'PROFILE.md');
        yield* fs.remove(file);
        const checked = yield* runDoctor(root, { check: true });
        Vitest.expect(checked.profiles.find((profile) => profile.name === name)?.status).toBe(
          'mismatched',
        );
        yield* runDoctor(root);
        Vitest.expect(yield* fs.exists(file)).toBe(true);
      }),
    ),
  );

  Vitest.it.effect('leaves a workspace-only profile untouched', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        yield* runDoctor(root);
        const extra = profileDir(path, root, 'workspace-only');
        yield* fs.makeDirectory(extra, { recursive: true });
        yield* fs.writeFileString(path.join(extra, 'PROFILE.md'), 'mine\n');
        const checked = yield* runDoctor(root, { check: true });
        Vitest.expect(checked.healthy).toBe(true);
        yield* runDoctor(root);
        Vitest.expect(yield* fs.readFileString(path.join(extra, 'PROFILE.md'))).toBe('mine\n');
      }),
    ),
  );
});
