import { type SpawnOptions, spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Effect, Schema } from 'effect';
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

const REPO_ROOT = resolve(import.meta.dirname, '../../../../../..');

const CLI_PACKAGES = ['mf-skills', 'mf-prompts', 'mf-profiles', 'mf-mode'] as const;

interface Manifest {
  readonly name: string;
  readonly version: string;
}

interface RunResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

const packageDir = (name: (typeof CLI_PACKAGES)[number]): string =>
  join(REPO_ROOT, 'packages', name);

const manifestOf = async (name: (typeof CLI_PACKAGES)[number]): Promise<Manifest> => {
  const text = await readFile(join(packageDir(name), 'package.json'), 'utf8');

  // SAFETY: every entry is a package.json this repository owns and the test
  // compares the decoded fields the binary reports; a malformed one fails the
  // assertions loudly rather than being trusted.
  return fromJson(text) as Manifest;
};

const run = (name: (typeof CLI_PACKAGES)[number], args: ReadonlyArray<string>) => {
  const main = join(packageDir(name), 'src/apps/cli/main.ts');

  const result = spawnSync('bun', ['run', main, ...args], {
    cwd: packageDir(name),
    encoding: 'utf8',
  });

  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

/** Run a command and collect its exit status and output without blocking the event loop. */
const runAsync = (
  command: string,
  args: ReadonlyArray<string>,
  options: SpawnOptions,
): Promise<RunResult> =>
  new Promise((resolveRun, reject) => {
    const child = spawn(command, args, options);
    let stdout = '';
    let stderr = '';

    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString('utf8');
    });
    child.once('error', reject);
    child.once('close', (status) => resolveRun({ status, stdout, stderr }));
  });

/** One throwaway workspace root. */
const withWorkspace = <A, E>(use: (root: string) => Effect.Effect<A, E>): Effect.Effect<A, E> =>
  Effect.acquireUseRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), 'mf-version-five-'))),
    use,
    (root) => Effect.promise(() => rm(root, { recursive: true, force: true })),
  );

Vitest.describe('version across every listed CLI runtime', () => {
  for (const name of CLI_PACKAGES) {
    Vitest.it(`${name} reports the version in its own package.json`, async () => {
      const cwd = packageDir(name);
      const main = join(cwd, 'src/apps/cli/main.ts');
      const manifest = await manifestOf(name);
      const json = await runAsync('bun', ['run', main, 'version', '--json'], { cwd });
      const flag = await runAsync('bun', ['run', main, '--version'], { cwd });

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
    });
  }

  Vitest.it.effect('version --dir reports an unmanaged store and then the manifest version', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const store = join(root, '.agents', 'skills');
        yield* Effect.promise(() => mkdir(store, { recursive: true }));

        const unmanaged = run('mf-skills', ['version', '--json', '--dir', root]);
        const unmanagedIdentity: unknown = fromJson(unmanaged.stdout.trim());
        Vitest.expect(unmanagedIdentity).toMatchObject({ store: { status: 'unmanaged' } });

        yield* Effect.promise(() =>
          writeFile(
            join(store, '.montflow-sync.json'),
            `${toJson({
              schemaVersion: 1,
              source: { path: '/checkout', version: '7.6.5', commit: 'd'.repeat(40) },
              syncedAt: '2026-10-28T00:00:00.000Z',
              skills: [],
            })}\n`,
          ),
        );

        const managed = run('mf-skills', ['version', '--json', '--dir', root]);
        const managedIdentity: unknown = fromJson(managed.stdout.trim());
        Vitest.expect(managedIdentity).toMatchObject({
          store: { status: 'managed', version: '7.6.5', commit: 'd'.repeat(40) },
        });
      }),
    ),
  );
});

Vitest.describe('compiled binary runtime', () => {
  let root = '';
  let artifact = '';
  let build: RunResult | undefined;

  Vitest.beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'mf-version-compiled-'));
    artifact = join(root, 'mf-profiles');
    const cwd = packageDir('mf-profiles');
    build = await runAsync(
      'bun',
      ['build', join(cwd, 'src/apps/cli/main.ts'), '--compile', '--outfile', artifact],
      { cwd },
    );
  });

  Vitest.afterAll(() => rm(root, { recursive: true, force: true }));

  Vitest.it('a compiled CLI still answers --version, version, and its own commands', async () => {
    const manifest = await manifestOf('mf-profiles');

    Vitest.expect(build?.status, build?.stderr).toBe(0);

    const offline = {
      encoding: 'utf8' as const,
      env: { PATH: '/usr/bin:/bin', HOME: '/tmp/opencode', CI: 'true' },
    };

    const flag = spawnSync(artifact, ['--version'], offline);
    Vitest.expect(flag.status).toBe(0);
    Vitest.expect(flag.stdout.trim().endsWith(`v${manifest.version}`)).toBe(true);

    const json = spawnSync(artifact, ['version', '--json', '--dir', root], offline);
    Vitest.expect(json.status, json.stderr).toBe(0);
    const identity: unknown = fromJson(json.stdout.trim());
    Vitest.expect(identity).toMatchObject({
      name: manifest.name,
      version: manifest.version,
      source: 'generated',
    });
    Vitest.expect(identity).not.toHaveProperty('checkout');

    const list = spawnSync(artifact, ['list', '--dir', root], offline);
    Vitest.expect(list.status, list.stderr).toBe(0);
  });
});

Vitest.describe('Cli.run failure contract runtime', () => {
  Vitest.it('prints a handler failure to stderr, keeps stdout empty, and exits 1', async () => {
    await mkdir(join(REPO_ROOT, 'packages/version/.tmp'), { recursive: true });
    const root = await mkdtemp(join(REPO_ROOT, 'packages/version/.tmp/failure-'));

    Vitest.onTestFinished(() => rm(root, { recursive: true, force: true }));
    const script = join(root, 'failing.ts');
    const entry = join(REPO_ROOT, 'packages/version/src/index.ts');
    await writeFile(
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

    const result = spawnSync('bun', ['run', script], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
      // oxlint-disable-next-line montflow/no-process-env -- the spawned script needs the runner's PATH; only the opt-out is overridden.
      env: { ...process.env, MONTFLOW_NO_UPDATE_CHECK: '1' },
    });

    Vitest.expect(result.status).toBe(1);
    Vitest.expect(result.stdout).toBe('');
    Vitest.expect(result.stderr).toContain('boom');
  });
});
