import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Effect } from 'effect';
import * as Vitest from '@effect/vitest';

/**
 * The CLI identity invariant: `apps/cli` (`mf`) reports the version its
 * `package.json` declares, through both `--version` and `version --json`,
 * whether run from source (`src/main.ts`) or from the built bundle (`dist/mf.js`).
 */

const REPO_ROOT = resolve(import.meta.dirname, '../../../../../..');
const CLI_DIR = join(REPO_ROOT, 'apps', 'cli');

interface Manifest {
  readonly name: string;
  readonly version: string;
}

const manifestOf = async (): Promise<Manifest> => {
  const text = await readFile(join(CLI_DIR, 'package.json'), 'utf8');
  // SAFETY: apps/cli/package.json is owned by this repository and the test
  // compares the decoded fields the binary reports; a malformed one fails loudly.
  return JSON.parse(text) as Manifest;
};

const runEntry = (entry: string, args: ReadonlyArray<string>) => {
  const result = spawnSync('bun', ['run', entry, ...args], {
    cwd: CLI_DIR,
    encoding: 'utf8',
    // oxlint-disable-next-line montflow/no-process-env -- the spawned CLI needs the runner's PATH; only the update check is disabled.
    env: { ...process.env, MONTFLOW_NO_UPDATE_CHECK: '1' },
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

/** One throwaway workspace root. */
const withWorkspace = <A, E>(use: (root: string) => Effect.Effect<A, E>): Effect.Effect<A, E> =>
  Effect.acquireUseRelease(
    Effect.promise(() => mkdtemp(join(tmpdir(), 'mf-version-cli-'))),
    use,
    (root) => Effect.promise(() => rm(root, { recursive: true, force: true })),
  );

Vitest.describe('version across mf CLI runtime', () => {
  Vitest.it(
    'apps/cli/src/main.ts reports the version in apps/cli/package.json',
    async () => {
      const manifest = await manifestOf();
      const main = join(CLI_DIR, 'src', 'main.ts');
      const json = runEntry(main, ['version', '--json']);
      const flag = runEntry(main, ['--version']);

      Vitest.expect(json.status, 'mf version --json').toBe(0);
      Vitest.expect(json.stderr, 'mf stderr').toBe('');
      const lines = json.stdout.trim().split('\n');
      Vitest.expect(lines, 'mf stdout is one JSON line').toHaveLength(1);
      const identity: unknown = JSON.parse(lines[0] ?? '');
      Vitest.expect(identity).toMatchObject({
        name: manifest.name,
        version: manifest.version,
        source: 'package',
      });
      Vitest.expect(flag.status, 'mf --version').toBe(0);
      Vitest.expect(flag.stdout.trim().endsWith(`v${manifest.version}`)).toBe(true);
    },
    120_000,
  );

  Vitest.it.effect('version --dir reports an unmanaged store and then the manifest version', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const main = join(CLI_DIR, 'src', 'main.ts');
        const store = join(root, '.agents', 'skills');
        yield* Effect.promise(() => mkdir(store, { recursive: true }));

        const unmanaged = runEntry(main, ['version', '--json', '--dir', root]);
        const unmanagedIdentity: unknown = JSON.parse(unmanaged.stdout.trim());
        Vitest.expect(unmanagedIdentity).toMatchObject({ store: { status: 'unmanaged' } });

        yield* Effect.promise(() =>
          writeFile(
            join(store, '.montflow-sync.json'),
            `${JSON.stringify({
              schemaVersion: 1,
              source: { path: '/checkout', version: '7.6.5', commit: 'd'.repeat(40) },
              syncedAt: '2026-10-28T00:00:00.000Z',
              skills: [],
            })}\n`,
          ),
        );

        const managed = runEntry(main, ['version', '--json', '--dir', root]);
        const managedIdentity: unknown = JSON.parse(managed.stdout.trim());
        Vitest.expect(managedIdentity).toMatchObject({
          store: { status: 'managed', version: '7.6.5', commit: 'd'.repeat(40) },
        });
      }),
    ),
  );
});

Vitest.describe('built bundle runtime', () => {
  Vitest.it(
    'built apps/cli/dist/mf.js answers --version, version --json, and version --dir',
    async () => {
      const root = await mkdtemp(join(tmpdir(), 'mf-version-bundle-'));
      try {
        const manifest = await manifestOf();
        const build = spawnSync('bun', ['run', '--shell=bun', 'build'], {
          cwd: CLI_DIR,
          encoding: 'utf8',
        });
        Vitest.expect(build.status, build.stderr).toBe(0);

        const bundle = join(CLI_DIR, 'dist', 'mf.js');
        const flag = runEntry(bundle, ['--version']);
        Vitest.expect(flag.status, flag.stderr).toBe(0);
        Vitest.expect(flag.stdout.trim().endsWith(`v${manifest.version}`)).toBe(true);

        const json = runEntry(bundle, ['version', '--json', '--dir', root]);
        Vitest.expect(json.status, json.stderr).toBe(0);
        const identity: unknown = JSON.parse(json.stdout.trim());
        Vitest.expect(identity).toMatchObject({
          name: manifest.name,
          version: manifest.version,
        });
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
    120_000,
  );
});

Vitest.describe('Cli.run failure contract runtime', () => {
  Vitest.it(
    'prints a handler failure to stderr, keeps stdout empty, and exits 1',
    async () => {
      await mkdir(join(REPO_ROOT, 'packages/version/.tmp'), { recursive: true });
      const root = await mkdtemp(join(REPO_ROOT, 'packages/version/.tmp/failure-'));
      try {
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
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    },
    120_000,
  );
});
