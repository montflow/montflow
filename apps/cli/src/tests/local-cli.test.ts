import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Stream } from 'effect';
import { ChildProcess } from 'effect/process';
import { LOCAL_REEXEC_ENV } from '../loader/local-cli.ts';

const CLI_DIR = `${import.meta.dirname}/../..`;

const MAIN_PATH = `${CLI_DIR}/src/main.ts`;

/** A local CLI that prints its argv and the loop guard instead of running. */
const FAKE_BIN = `console.log(['local mf', ...process.argv.slice(2), process.env.${LOCAL_REEXEC_ENV}].join(' '));\n`;

/** Run the CLI from source, as a global `mf` would start, in `cwd`. */
const mf = (cwd: string, guard = '', args: ReadonlyArray<string> = ['version']) =>
  Effect.gen(function* () {
    const child = yield* ChildProcess.make('bun', [MAIN_PATH, '--no-update-check', ...args], {
      cwd,
      env: { [LOCAL_REEXEC_ENV]: guard },
      extendEnv: true,
    });

    const [stdout, stderr, exitCode] = yield* Effect.all(
      [
        child.stdout.pipe(Stream.decodeText(), Stream.mkString),
        child.stderr.pipe(Stream.decodeText(), Stream.mkString),
        child.exitCode,
      ],
      { concurrency: 'unbounded' },
    );

    return { stdout, stderr, exitCode };
  }).pipe(Effect.scoped);

/** A Git repo whose `node_modules/@montflow/cli` is made by `install`; returns a subdirectory of it. */
const repoWithCli = (
  install: (target: string) => Effect.Effect<void, unknown, FileSystem.FileSystem>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-local-cli-' });
    yield* fs.makeDirectory(path.join(root, '.git'));
    yield* fs.makeDirectory(path.join(root, 'node_modules/@montflow'), { recursive: true });
    yield* install(path.join(root, 'node_modules/@montflow/cli'));
    yield* fs.makeDirectory(path.join(root, 'src'));

    return path.join(root, 'src');
  });

const fakeCli = (bin: string | undefined) => (target: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(target);
    yield* fs.writeFileString(`${target}/package.json`, '{ "bin": { "mf": "./mf.js" } }\n');

    if (bin !== undefined) yield* fs.writeFileString(`${target}/mf.js`, bin);
  });

Vitest.layer(NodeServices.layer)('local CLI re-exec', (it) => {
  it.effect('a global mf inside a repo with a local install runs the local one', () =>
    Effect.gen(function* () {
      const cwd = yield* repoWithCli(fakeCli(FAKE_BIN));
      const result = yield* mf(cwd);

      Vitest.expect(result.stdout).toMatch(
        /^local mf --no-update-check version \/.*\/node_modules\/@montflow\/cli\n$/,
      );
      Vitest.expect(result.exitCode).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect('a guard naming this CLI keeps the run in process', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const cwd = yield* repoWithCli(fakeCli(FAKE_BIN));
      const result = yield* mf(cwd, yield* fs.realPath(CLI_DIR));

      Vitest.expect(result.stdout).not.toContain('local mf');
      Vitest.expect(result.exitCode).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect('an inherited guard naming another CLI still re-executes', () =>
    Effect.gen(function* () {
      const cwd = yield* repoWithCli(fakeCli(FAKE_BIN));
      const result = yield* mf(cwd, '/elsewhere/node_modules/@montflow/cli');

      Vitest.expect(result.stdout).toContain('local mf --no-update-check version');
      Vitest.expect(result.exitCode).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect('a local install that is this package runs in process', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* repoWithCli((target) => fs.symlink(path.resolve(CLI_DIR), target));
      const result = yield* mf(cwd);

      Vitest.expect(result.stdout).not.toContain('local mf');
      Vitest.expect(result.exitCode).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect('update runs in this CLI even when the repo pins another', () =>
    Effect.gen(function* () {
      const cwd = yield* repoWithCli(fakeCli(FAKE_BIN));
      const result = yield* mf(cwd, '', ['update', '--help']);

      Vitest.expect(result.stdout).not.toContain('local mf');
      Vitest.expect(result.stdout).toContain('--to string');
      Vitest.expect(result.exitCode).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect('a local install without its binary fails instead of running this one', () =>
    Effect.gen(function* () {
      const cwd = yield* repoWithCli(fakeCli(undefined));
      const result = yield* mf(cwd);

      Vitest.expect(result.stderr).toContain('its mf binary is missing');
      Vitest.expect(result.exitCode).toBe(1);
    }).pipe(Effect.scoped),
  );
});
