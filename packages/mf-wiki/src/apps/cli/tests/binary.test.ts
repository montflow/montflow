import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Stream } from 'effect';
import { ChildProcess } from 'effect/process';

/**
 * The real `mf wiki verify` command, spawned through the root `apps/cli` binary: a
 * finding exits non-zero and names its file and check; a clean wiki exits zero.
 */

/** Spawn `mf wiki verify --dir <root>` with the update check opted out and collect its output. */
const run = (root: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const main = path.resolve(import.meta.dirname, '../../../../../../apps/cli/src/main.ts');

    const handle = yield* ChildProcess.make('bun', ['run', main, 'wiki', 'verify', '--dir', root], {
      env: { MONTFLOW_NO_UPDATE_CHECK: '1' },
      extendEnv: true,
    });

    const [stdout, stderr, status] = yield* Effect.all(
      [
        handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
        handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
        handle.exitCode,
      ],
      { concurrency: 'unbounded' },
    );

    return { status, output: `${stdout}\n${stderr}` };
  }).pipe(Effect.scoped);

const withRepo = <A, E, R>(
  files: Record<string, string>,
  use: (root: string) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-wiki-cli-' });

    for (const [rel, text] of Object.entries(files)) {
      const absolute = path.join(root, rel);
      yield* fs.makeDirectory(path.dirname(absolute), { recursive: true });
      yield* fs.writeFileString(absolute, text);
    }

    return yield* use(root);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

Vitest.describe('mf wiki verify (binary)', () => {
  Vitest.it.effect(
    'exits non-zero and names the file and check of each finding',
    () =>
      withRepo(
        {
          'wiki/index.md': '# Home\n\n- [A](./a.md)\n',
          'wiki/a.md': 'Value.\n\n[gone](./missing.md)\n',
        },
        (root) =>
          Effect.gen(function* () {
            const result = yield* run(root);

            Vitest.expect(result.status).not.toBe(0);
            Vitest.expect(result.output).toContain('wiki/a.md');
            Vitest.expect(result.output).toContain('relative-links');
          }),
      ),
    { timeout: 60_000 },
  );

  Vitest.it.effect(
    'exits zero when every wiki passes',
    () =>
      withRepo(
        {
          'wiki/index.md': '# Home\n\n- [A](./a.md)\n',
          'wiki/a.md': 'Value.\n',
        },
        (root) =>
          Effect.gen(function* () {
            const result = yield* run(root);

            Vitest.expect(result.status).toBe(0);
          }),
      ),
    { timeout: 60_000 },
  );
});
