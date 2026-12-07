import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

/**
 * The built `mf` bundle must keep a working doctor for every payload-bearing
 * domain: running `apps/cli/dist/mf.js <domain> doctor` installs and re-checks
 * each domain's payload cleanly without any `not usable` diagnostics.
 */

const DOMAINS = ['skills', 'prompts', 'profiles', 'references', 'model-fallback', 'mode'] as const;

/** Run a command and return its status and combined output. */
const spawn = (command: string, args: ReadonlyArray<string>, cwd: string) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const handle = yield* spawner.spawn(
      ChildProcess.make(command, [...args], {
        cwd,
        extendEnv: true,
        env: { MONTFLOW_NO_UPDATE_CHECK: '1', CI: 'true' },
      }),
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

Vitest.describe('built mf bundle doctor', () => {
  Vitest.it.effect(
    'every payload-bearing domain installs and re-checks its payload via apps/cli/dist/mf.js',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;

        const repoRoot = path.resolve(
          import.meta.dirname,
          '..',
          '..',
          '..',
          '..',
          '..',
          '..',
          '..',
        );

        const cliDir = path.join(repoRoot, 'apps', 'cli');
        const bundle = path.join(cliDir, 'dist', 'mf.js');

        const build = yield* spawn(
          'bun',
          ['run', '--shell=bun', '--cwd', cliDir, 'build'],
          repoRoot,
        );

        Vitest.expect(build.status, `apps/cli build: ${build.output}`).toBe(0);

        for (const domain of DOMAINS) {
          const root = yield* fs.makeTempDirectoryScoped({ prefix: `mf-${domain}-doctor-` });

          const repair = yield* spawn('bun', [bundle, domain, 'doctor', '--dir', root], root);
          Vitest.expect(repair.status, `${domain} repair: ${repair.output}`).toBe(0);
          Vitest.expect(repair.output).not.toContain('not usable');

          const check = yield* spawn(
            'bun',
            [bundle, domain, 'doctor', '--check', '--dir', root],
            root,
          );

          Vitest.expect(check.status, `${domain} check: ${check.output}`).toBe(0);
          Vitest.expect(check.output).not.toContain('not usable');
        }
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
    180_000,
  );
});
