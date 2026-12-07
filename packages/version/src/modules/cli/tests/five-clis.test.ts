import { NodeServices } from '@effect/platform-node';
import { Effect, Schema, Stream } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import * as Vitest from '@effect/vitest';

const fromJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/**
 * The cross-package invariant: every listed `mf-*` binary reports
 * the version its own `package.json` declares, through both `--version` and
 * `version --json`.
 *
 * This spawns the real binaries on purpose. A unit test over the shared
 * renderer cannot catch a package that was never wired to it, and that is the
 * exact drift this task exists to prevent. Each `it` spawns only its own
 * package's two binaries, so no single hook carries every cold `bun` start.
 */

const CLI_PACKAGES = ['mf-skills', 'mf-prompts', 'mf-profiles', 'mf-mode'] as const;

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

const packageDir = (name: (typeof CLI_PACKAGES)[number]) =>
  Effect.gen(function* () {
    const path = yield* Path;

    return path.join(yield* repoRoot, 'packages', name);
  });

const manifestOf = (name: (typeof CLI_PACKAGES)[number]) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const text = yield* fs.readFileString(path.join(yield* packageDir(name), 'package.json'));

    // SAFETY: every entry is a package.json this repository owns and the test
    // compares the decoded fields the binary reports; a malformed one fails the
    // assertions loudly rather than being trusted.
    return fromJson(text) as Manifest;
  });

const run = (name: (typeof CLI_PACKAGES)[number], args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const path = yield* Path;
    const cwd = yield* packageDir(name);
    const main = path.join(cwd, 'src/apps/cli/main.ts');

    return yield* runProcess('bun', ['run', main, ...args], { cwd });
  });

/** One throwaway workspace root. */
const withWorkspace = <A, E, R>(use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-version-five-' });

    return yield* use(root);
  });

Vitest.layer(NodeServices.layer)('version across every listed CLI runtime', (it) => {
  for (const name of CLI_PACKAGES) {
    it.effect(`${name} reports the version in its own package.json`, () =>
      Effect.gen(function* () {
        const path = yield* Path;
        const cwd = yield* packageDir(name);
        const main = path.join(cwd, 'src/apps/cli/main.ts');
        const manifest = yield* manifestOf(name);
        const json = yield* runProcess('bun', ['run', main, 'version', '--json'], { cwd });
        const flag = yield* runProcess('bun', ['run', main, '--version'], { cwd });

        Vitest.expect(json.status, `${name} version --json`).toBe(0);
        Vitest.expect(json.stderr, `${name} stderr`).toBe('');
        const lines = json.stdout.trim().split('\n');
        Vitest.expect(lines, `${name} stdout is one JSON line`).toHaveLength(1);
        const identity: unknown = fromJson(lines[0] ?? '');
        Vitest.expect(identity).toMatchObject({
          name: manifest.name,
          version: manifest.version,
          source: 'package',
        });
        Vitest.expect(flag.status, `${name} --version`).toBe(0);
        Vitest.expect(flag.stdout.trim().endsWith(`v${manifest.version}`)).toBe(true);
      }),
    );
  }

  it.effect('version --dir reports an unmanaged store and then the manifest version', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path;
        const store = path.join(root, '.agents', 'skills');
        yield* fs.makeDirectory(store, { recursive: true });

        const unmanaged = yield* run('mf-skills', ['version', '--json', '--dir', root]);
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

        const managed = yield* run('mf-skills', ['version', '--json', '--dir', root]);
        const managedIdentity: unknown = fromJson(managed.stdout.trim());
        Vitest.expect(managedIdentity).toMatchObject({
          store: { status: 'managed', version: '7.6.5', commit: 'd'.repeat(40) },
        });
      }),
    ),
  );
});

Vitest.layer(NodeServices.layer)('compiled binary runtime', (it) => {
  it.effect('a compiled CLI still answers --version, version, and its own commands', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-version-compiled-' });
      const artifact = path.join(root, 'mf-profiles');
      const cwd = yield* packageDir('mf-profiles');

      const build = yield* runProcess(
        'bun',
        ['build', path.join(cwd, 'src/apps/cli/main.ts'), '--compile', '--outfile', artifact],
        { cwd },
      );

      const manifest = yield* manifestOf('mf-profiles');

      Vitest.expect(build.status, build.stderr).toBe(0);

      const offline = {
        env: { PATH: '/usr/bin:/bin', HOME: '/tmp/opencode', CI: 'true' },
      };

      const flag = yield* runProcess(artifact, ['--version'], offline);
      Vitest.expect(flag.status).toBe(0);
      Vitest.expect(flag.stdout.trim().endsWith(`v${manifest.version}`)).toBe(true);

      const json = yield* runProcess(artifact, ['version', '--json', '--dir', root], offline);
      Vitest.expect(json.status, json.stderr).toBe(0);
      const identity: unknown = fromJson(json.stdout.trim());
      Vitest.expect(identity).toMatchObject({
        name: manifest.name,
        version: manifest.version,
        source: 'generated',
      });
      Vitest.expect(identity).not.toHaveProperty('checkout');

      const list = yield* runProcess(artifact, ['list', '--dir', root], offline);
      Vitest.expect(list.status, list.stderr).toBe(0);
    }),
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
        // oxlint-disable-next-line montflow/no-process-env -- the spawned script needs the runner's PATH; only the opt-out is overridden.
        env: { ...process.env, MONTFLOW_NO_UPDATE_CHECK: '1' },
      });

      Vitest.expect(result.status).toBe(1);
      Vitest.expect(result.stdout).toBe('');
      Vitest.expect(result.stderr).toContain('boom');
    }),
  );
});
