import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import { LOCK_FILE, type Lock, STANDALONE_OWNER, readLock, writeLock } from '../index.js';

const TestLive = NodeServices.layer;

const HASH = `sha256-${'a'.repeat(64)}`;

const repo = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.makeTempDirectoryScoped({ prefix: 'mf-lock-' });
});

/** A temp repo whose lock.json holds `text`. */
const repoWithLock = (text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* repo;
    const file = path.join(root, LOCK_FILE);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, text);

    return root;
  });

Vitest.describe('readLock', () => {
  Vitest.it.effect('decodes the lock from the issue', () =>
    Effect.gen(function* () {
      const lock = yield* readLock(
        yield* repoWithLock(`{
          "montflow": "1.0.0",
          "artifacts": {
            ".agents/skills/mf-mode": { "kind": "skill", "package": "@montflow/mode", "hash": "${HASH}" },
            ".agents/skills/caveman-compression": { "kind": "skill", "package": "montflow", "hash": "${HASH}" }
          }
        }`),
      );

      Vitest.expect(lock?.montflow).toBe('1.0.0');
      Vitest.expect(lock?.artifacts['.agents/skills/mf-mode']?.package).toBe('@montflow/mode');
      Vitest.expect(lock?.artifacts['.agents/skills/caveman-compression']?.package).toBe(
        STANDALONE_OWNER,
      );
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('is undefined before doctor first writes it', () =>
    Effect.gen(function* () {
      Vitest.expect(yield* readLock(yield* repo)).toBeUndefined();
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('rejects an unknown field, a malformed hash, and a path outside the repo', () =>
    Effect.gen(function* () {
      const entry = `"kind": "skill", "package": "@montflow/mode"`;

      const extra = yield* readLock(
        yield* repoWithLock(`{ "montflow": "1.0.0", "artifacts": {}, "schema": 1 }`),
      ).pipe(Effect.flip);

      const hash = yield* readLock(
        yield* repoWithLock(
          `{ "montflow": "1.0.0", "artifacts": { ".agents/skills/x": { ${entry}, "hash": "md5-1" } } }`,
        ),
      ).pipe(Effect.flip);

      const escape = yield* readLock(
        yield* repoWithLock(
          `{ "montflow": "1.0.0", "artifacts": { "../outside": { ${entry}, "hash": "${HASH}" } } }`,
        ),
      ).pipe(Effect.flip);

      Vitest.expect(extra.message).toContain('["schema"]');
      Vitest.expect(hash.message).toContain('["hash"]');
      Vitest.expect(escape.message).toContain('["../outside"]');
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );
});

Vitest.describe('writeLock', () => {
  Vitest.it.effect('writes artifacts sorted by path and reads back the same lock', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* repo;

      const lock: Lock = {
        montflow: '1.0.0',
        artifacts: {
          '.agents/skills/zeta': { kind: 'skill', package: STANDALONE_OWNER, hash: HASH },
          '.agents/@montflow/prompts/commit.json': {
            kind: 'prompt',
            package: '@montflow/prompts',
            hash: HASH,
          },
        },
      };

      yield* writeLock(root, lock);

      const text = yield* fs.readFileString(path.join(root, LOCK_FILE));

      Vitest.expect(text.indexOf('prompts/commit.json')).toBeLessThan(text.indexOf('skills/zeta'));
      Vitest.expect(text.endsWith('}\n')).toBe(true);
      Vitest.expect(yield* readLock(root)).toEqual(lock);
      Vitest.expect(yield* fs.readDirectory(path.dirname(path.join(root, LOCK_FILE)))).toEqual([
        'lock.json',
      ]);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );
});
