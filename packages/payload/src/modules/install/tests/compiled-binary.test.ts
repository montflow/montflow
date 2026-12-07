import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

/**
 * The compiled binary must keep a working doctor: `bun build --compile` does
 * not expose the package directory, so the embedded payload and the statically
 * imported manifest are the only sources at runtime.
 *
 * Every package that has a manifest is covered. There is no `mf-sessions`
 * package at HEAD and this test does not invent one.
 */

const TestLive = NodeServices.layer;

const PACKAGES = [
  'mf-skills',
  'mf-prompts',
  'mf-profiles',
  'mf-references',
  'mf-model-fallback',
  'mf-mode',
] as const;

/**
 * Run a command and return its status and combined output. Only the compiled
 * artifact, invoked by absolute path, runs hermetically. The build step extends
 * the runner environment so `bun` resolves on PATH (~/.bun/bin on ubuntu-latest
 * CI, /usr/bin on the dev host).
 */
const spawn = (command: string, args: ReadonlyArray<string>, cwd: string, hermetic = true) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const handle = yield* spawner.spawn(
      ChildProcess.make(
        command,
        [...args],
        hermetic
          ? { cwd, env: { PATH: '/usr/bin:/bin', HOME: '/tmp/opencode', CI: 'true' } }
          : { cwd, extendEnv: true },
      ),
    );

    const [stdout, stderr, status] = yield* Effect.all(
      [
        Stream.mkString(Stream.decodeText(handle.stdout)),
        Stream.mkString(Stream.decodeText(handle.stderr)),
        handle.exitCode,
      ],
      { concurrency: 'unbounded' },
    );

    return { status, output: `${stdout}${stderr}` };
  }).pipe(Effect.scoped);

Vitest.describe('compiled binary doctor', () => {
  Vitest.it.effect(
    'every package with a manifest installs and re-checks its payload from the embed',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..', '..', '..', '..');

        for (const pkg of PACKAGES) {
          const packageDir = path.join(repoRoot, 'packages', pkg);
          const scratch = yield* fs.makeTempDirectoryScoped({ prefix: `mf-${pkg}-compiled-` });
          const artifact = path.join(scratch, `mf-${pkg}`);

          // The build step inherits the parent PATH so `bun` resolves; the
          // compiled artifact runs hermetically below.
          const build = yield* spawn(
            'bun',
            ['build', 'src/apps/cli/main.ts', '--compile', '--outfile', artifact],
            packageDir,
            false,
          );

          Vitest.expect(build.status, `${pkg} build: ${build.output}`).toBe(0);

          const root = yield* fs.makeTempDirectoryScoped({ prefix: `mf-${pkg}-doctor-` });
          const repair = yield* spawn(artifact, ['doctor', '--dir', root], root);
          Vitest.expect(repair.status, `${pkg} repair: ${repair.output}`).toBe(0);
          Vitest.expect(repair.output).not.toContain('not usable');

          const check = yield* spawn(artifact, ['doctor', '--check', '--dir', root], root);
          Vitest.expect(check.status, `${pkg} check: ${check.output}`).toBe(0);
          Vitest.expect(check.output).not.toContain('not usable');
        }
      }).pipe(Effect.provide(TestLive)),
    180_000,
  );
});
