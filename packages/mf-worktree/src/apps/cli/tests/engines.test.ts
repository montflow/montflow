import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import { CONFIG_FILE } from '@montflow/cli';
import { Engines } from '../index.js';

/** A temp repo with a package.json and, when given, a config.json. */
const repoWith = (config?: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-worktree-engines-' });
    yield* fs.writeFileString(path.join(root, 'package.json'), '{}\n');

    if (config !== undefined) {
      yield* fs.makeDirectory(path.join(root, '.agents/@montflow'), { recursive: true });
      yield* fs.writeFileString(path.join(root, CONFIG_FILE), config);
    }

    return root;
  });

const configRow = (root: string) =>
  Engines.verify(root).pipe(Effect.map((rows) => rows.find((row) => row.check === 'config')));

Vitest.layer(NodeServices.layer)('worktree verify', (it) => {
  it.effect('reads the worktree key of config.json', () =>
    Effect.gen(function* () {
      Vitest.expect(yield* configRow(yield* repoWith())).toEqual({
        check: 'config',
        status: 'ok',
        target: CONFIG_FILE,
        detail: 'no worktree key; nothing to copy or set up',
      });

      const valid = yield* repoWith('{ "worktree": { "copy": [".env"] } }');

      Vitest.expect((yield* configRow(valid))?.detail).toBe('valid');
    }).pipe(Effect.scoped),
  );

  it.effect('reports an unsafe copy entry or an undecodable config as invalid', () =>
    Effect.gen(function* () {
      const unsafe = yield* configRow(
        yield* repoWith('{ "worktree": { "copy": [".env", "../outside"] } }'),
      );

      Vitest.expect(unsafe?.status).toBe('invalid');
      Vitest.expect(unsafe?.detail).toContain('copy entry "../outside": path escapes the worktree');

      const emptyStep = yield* configRow(yield* repoWith('{ "worktree": { "setup": [[]] } }'));

      Vitest.expect(emptyStep?.status).toBe('invalid');
      Vitest.expect(emptyStep?.detail).toContain('["worktree"]["setup"][0]');
    }).pipe(Effect.scoped),
  );
});
