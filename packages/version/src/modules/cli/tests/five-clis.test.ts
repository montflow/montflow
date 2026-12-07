import { NodeServices } from '@effect/platform-node';
import { Effect, Schema, Stream } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import * as Vitest from '@effect/vitest';

const fromJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/**
 * The CLI identity invariant: `apps/cli` (`mf`) reports the version its
 * `package.json` declares, through both `--version` and `version --json`,
 * whether run from source (`src/main.ts`) or from the built bundle (`dist/mf.js`).
 */

interface Manifest {
  readonly name: string;
  readonly version: string;
}

interface RunResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

/** Run a command to completion and collect its exit status and both output streams. */
const runProcess = (
  command: string,
  args: ReadonlyArray<string>,
  options?: ChildProcess.CommandOptions,
) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const child = yield* spawner.spawn(
      ChildProcess.make(command, args, { ...options, stdin: 'ignore' }),
    );

    const [status, stdout, stderr] = yield* Effect.all(
      [
        child.exitCode,
        Stream.mkString(Stream.decodeText(child.stdout)),
        Stream.mkString(Stream.decodeText(child.stderr)),
      ],
      { concurrency: 'unbounded' },
    );

    return { status, stdout, stderr } satisfies RunResult;
  }).pipe(Effect.scoped);

/** The repository root, six levels above this test directory. */
const repoRoot = Effect.gen(function* () {
  const path = yield* Path;

  return path.resolve(import.meta.dirname, '../../../../../..');
});

/** The `apps/cli` package directory. */
const cliDir = Effect.gen(function* () {
  const path = yield* Path;

  return path.join(yield* repoRoot, 'apps', 'cli');
});

const manifestOf = Effect.gen(function* () {
  const fs = yield* FileSystem;
  const path = yield* Path;
  const text = yield* fs.readFileString(path.join(yield* cliDir, 'package.json'));

  // SAFETY: apps/cli/package.json is owned by this repository and the test
  // compares the decoded fields the binary reports; a malformed one fails loudly.
  return fromJson(text) as Manifest;
});

/** Run the CLI entry (source or bundle) from the apps/cli directory. */
const runEntry = (entry: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const cwd = yield* cliDir;

    return yield* runProcess('bun', ['run', entry, ...args], {
      cwd,
      extendEnv: true,
      env: { MONTFLOW_NO_UPDATE_CHECK: '1' },
    });
  });

/** One throwaway workspace root. */
const withWorkspace = <A, E, R>(use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-version-cli-' });

    return yield* use(root);
  });

Vitest.layer(NodeServices.layer)('version across mf CLI runtime', (it) => {
  it.effect('apps/cli/src/main.ts reports the version in apps/cli/package.json', () =>
    Effect.gen(function* () {
      const path = yield* Path;
      const main = path.join(yield* cliDir, 'src', 'main.ts');
      const manifest = yield* manifestOf;
      const json = yield* runEntry(main, ['version', '--json']);
      const flag = yield* runEntry(main, ['--version']);

      Vitest.expect(json.status, 'mf version --json').toBe(0);
      Vitest.expect(json.stderr, 'mf stderr').toBe('');
      const lines = json.stdout.trim().split('\n');
      Vitest.expect(lines, 'mf stdout is one JSON line').toHaveLength(1);
      const identity: unknown = fromJson(lines[0] ?? '');
      Vitest.expect(identity).toMatchObject({
        name: manifest.name,
        version: manifest.version,
        source: 'package',
      });
      Vitest.expect(flag.status, 'mf --version').toBe(0);
      Vitest.expect(flag.stdout.trim().endsWith(`v${manifest.version}`)).toBe(true);
    }),
  );

  it.effect('version --dir reports an unmanaged store and then the manifest version', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path;
        const main = path.join(yield* cliDir, 'src', 'main.ts');
        const store = path.join(root, '.agents', 'skills');
        yield* fs.makeDirectory(store, { recursive: true });

        const unmanaged = yield* runEntry(main, ['version', '--json', '--dir', root]);
        const unmanagedIdentity: unknown = fromJson(unmanaged.stdout.trim());
        Vitest.expect(unmanagedIdentity).toMatchObject({ store: { status: 'unmanaged' } });

        yield* fs.writeFileString(
          path.join(store, '.montflow-sync.json'),
          `${toJson({
            schemaVersion: 1,
            source: { path: '/checkout', version: '7.6.5', commit: 'd'.repeat(40) },
            syncedAt: '2026-10-28T00:00:00.000Z',
            skills: [],
          })}\n`,
        );

        const managed = yield* runEntry(main, ['version', '--json', '--dir', root]);
        const managedIdentity: unknown = fromJson(managed.stdout.trim());
        Vitest.expect(managedIdentity).toMatchObject({
          store: { status: 'managed', version: '7.6.5', commit: 'd'.repeat(40) },
        });
      }),
    ),
  );
});

Vitest.layer(NodeServices.layer)('built bundle runtime', (it) => {
  it.effect('built apps/cli/dist/mf.js answers --version, version --json, and version --dir', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const path = yield* Path;
        const manifest = yield* manifestOf;
        const cwd = yield* cliDir;
        const build = yield* runProcess('bun', ['run', '--shell=bun', 'build'], { cwd });
        Vitest.expect(build.status, build.stderr).toBe(0);

        const bundle = path.join(cwd, 'dist', 'mf.js');
        const flag = yield* runEntry(bundle, ['--version']);
        Vitest.expect(flag.status, flag.stderr).toBe(0);
        Vitest.expect(flag.stdout.trim().endsWith(`v${manifest.version}`)).toBe(true);

        const json = yield* runEntry(bundle, ['version', '--json', '--dir', root]);
        Vitest.expect(json.status, json.stderr).toBe(0);
        const identity: unknown = fromJson(json.stdout.trim());
        Vitest.expect(identity).toMatchObject({
          name: manifest.name,
          version: manifest.version,
        });
      }),
    ),
  );
});

Vitest.layer(NodeServices.layer)('Cli.run failure contract runtime', (it) => {
  it.effect('prints a handler failure to stderr, keeps stdout empty, and exits 1', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path;
      const repo = yield* repoRoot;
      const scratch = path.join(repo, 'packages/version/.tmp');
      yield* fs.makeDirectory(scratch, { recursive: true });
      const root = yield* fs.makeTempDirectoryScoped({ directory: scratch, prefix: 'failure-' });
      const script = path.join(root, 'failing.ts');
      const entry = path.join(repo, 'packages/version/src/index.ts');
      yield* fs.writeFileString(
        script,
        [
          "import { Effect } from 'effect';",
          "import { Command } from 'effect/cli';",
          `import { Cli } from '${entry}';`,
          "const command = Command.make('failing', {}, () => Effect.fail(new Error('boom')));",
          "Cli.run({ command, identity: { name: '@montflow/test', version: '1.2.3' }, packageRoot: process.cwd() });",
          '',
        ].join('\n'),
      );

      const result = yield* runProcess('bun', ['run', script], {
        cwd: repo,
        extendEnv: true,
        env: { MONTFLOW_NO_UPDATE_CHECK: '1' },
      });

      Vitest.expect(result.status).toBe(1);
      Vitest.expect(result.stdout).toBe('');
      Vitest.expect(result.stderr).toContain('boom');
    }),
  );
});
