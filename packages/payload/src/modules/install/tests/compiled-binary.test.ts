import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

/**
 * The built `mf` bundle must keep a working doctor for every payload-bearing
 * domain: running `apps/cli/dist/mf.js <domain> doctor` installs and re-checks
 * each domain's payload cleanly without any `not usable` diagnostics.
 *
 * The build is setup, so it runs once in `beforeAll`; each domain is its own
 * test, so no single chain of spawns has to fit one time budget.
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

/** Build apps/cli and report the bundle path it produces. */
const buildCli = Effect.gen(function* () {
  const path = yield* Path.Path;
  const repoRoot = path.resolve(import.meta.dirname, '..', '..', '..', '..', '..', '..');
  const cliDir = path.join(repoRoot, 'apps', 'cli');
  const build = yield* spawn('bun', ['run', '--shell=bun', '--cwd', cliDir, 'build'], repoRoot);

  return { build, bundle: path.join(cliDir, 'dist', 'mf.js') };
}).pipe(Effect.provide(NodeServices.layer));

Vitest.describe('built mf bundle doctor', () => {
  let bundle = '';

  Vitest.beforeAll(async () => {
    const built = await buildCli.pipe(Effect.runPromise);

    Vitest.expect(built.build.status, `apps/cli build: ${built.build.output}`).toBe(0);
    bundle = built.bundle;
  });

  Vitest.layer(NodeServices.layer)('per-domain doctor', (it) => {
    it.effect.each(DOMAINS)(
      '%s installs and re-checks its payload via apps/cli/dist/mf.js',
      (domain) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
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
        }).pipe(Effect.scoped),
    );
  });
});
