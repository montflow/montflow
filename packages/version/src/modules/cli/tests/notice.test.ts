import { NodeServices } from '@effect/platform-node';
import { Effect, Schema, Stream } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import * as Vitest from '@effect/vitest';
import * as UpdateCheck from '../../update-check/index.js';
import * as Cli from '../index.js';

const fromJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/**
 * The notice at the binary boundary: one stderr line when stale, silence when
 * current or unknown, and stdout/exit code untouched.
 *
 * The cache is seeded on disk before each spawn, so no test reaches the
 * network and the once-per-checkout suppression is exercised for real.
 */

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

const FAR_FUTURE = 4_102_444_800_000;

/** The repository root, six levels above this test directory. */
const repoRoot = Effect.gen(function* () {
  const path = yield* Path;

  return path.resolve(import.meta.dirname, '../../../../../..');
});

/** Facts about the checkout that the cache key and notice key are built from. */
const repoFacts = Effect.gen(function* () {
  const fs = yield* FileSystem;
  const path = yield* Path;
  const root = yield* repoRoot;
  const cli = path.join(root, 'apps', 'cli');

  const TOPLEVEL = (yield* runProcess('git', ['rev-parse', '--show-toplevel'], {
    cwd: root,
  })).stdout.trim();

  const HEAD = (yield* runProcess('git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim();

  const VERSION: string = Schema.decodeUnknownSync(
    Schema.fromJsonString(Schema.Struct({ version: Schema.String })),
  )(yield* fs.readFileString(path.join(cli, 'package.json'))).version;

  const KEY = UpdateCheck.cacheKey(
    '@montflow/cli',
    TOPLEVEL,
    VERSION,
    HEAD,
    UpdateCheck.DEFAULT_REMOTE,
  );

  return { TOPLEVEL, VERSION, KEY };
});

interface VerdictSeed {
  readonly verdict: UpdateCheck.Verdict;
  readonly notifiedAt?: number;
}

interface SeedEntry {
  readonly checkedAt: number;
  readonly expiresAt: number;
  readonly verdict: UpdateCheck.Verdict;
  notifiedAt?: number;
}

/** Write one cache entry for the repo checkout. */
const seedCache = (home: string, seed: VerdictSeed) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const { TOPLEVEL, VERSION, KEY } = yield* repoFacts;
    const dir = path.join(home, 'montflow');
    yield* fs.makeDirectory(dir, { recursive: true });

    const entry: SeedEntry = {
      checkedAt: FAR_FUTURE - 1,
      expiresAt: FAR_FUTURE,
      verdict: seed.verdict,
    };

    if (seed.notifiedAt !== undefined) entry.notifiedAt = seed.notifiedAt;
    yield* fs.writeFileString(
      path.join(dir, 'version-check.json'),
      `${toJson(
        seed.notifiedAt === undefined
          ? { schemaVersion: 1, entries: { [KEY]: entry } }
          : {
              schemaVersion: 1,
              entries: { [KEY]: entry },
              notices: {
                [UpdateCheck.noticeKey('@montflow/cli', TOPLEVEL, VERSION)]: seed.notifiedAt,
              },
            },
      )}\n`,
    );
  });

/** Run a spawned script with the given cache home. */
const runScript = (script: string, home: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const root = yield* repoRoot;

    return yield* runProcess('bun', ['run', script, ...args], {
      cwd: root,
      extendEnv: true,
      env: {
        CI: undefined,
        MONTFLOW_NO_UPDATE_CHECK: undefined,
        XDG_CACHE_HOME: home,
      },
    });
  });

/** One throwaway cache home + workspace + Cli.run harness script. */
const withSandbox = <A, E, R>(
  use: (sandbox: { home: string; workspace: string; harness: string }) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const root = yield* repoRoot;
    const { VERSION } = yield* repoFacts;
    const tmp = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-notice-' });
    const home = path.join(tmp, 'home');
    const workspace = path.join(tmp, 'workspace');
    yield* fs.makeDirectory(home, { recursive: true });
    yield* fs.makeDirectory(workspace, { recursive: true });

    const scratch = path.join(root, 'packages/version/.tmp');
    yield* fs.makeDirectory(scratch, { recursive: true });
    const scriptDir = yield* fs.makeTempDirectoryScoped({ directory: scratch, prefix: 'notice-' });
    const harness = path.join(scriptDir, 'harness.ts');
    const entry = path.join(root, 'packages/version/src/index.ts');
    const cliDirectory = path.join(root, 'apps', 'cli');
    yield* fs.writeFileString(
      harness,
      [
        "import { Console, Effect } from 'effect';",
        "import { Command } from 'effect/cli';",
        `import { Cli } from '${entry}';`,
        "const list = Command.make('list', {}, () => Console.log('ok'));",
        "const failCmd = Command.make('fail', {}, () => Effect.fail(new Error('missing')));",
        "const command = Command.make('mf').pipe(Command.withSubcommands([list, failCmd]));",
        `Cli.run({ command, identity: { name: '@montflow/cli', version: ${toJson(VERSION)} }, packageRoot: ${toJson(cliDirectory)} });`,
        '',
      ].join('\n'),
    );

    return yield* use({ home, workspace, harness });
  });

Vitest.layer(NodeServices.layer)('cli update notice runtime', (it) => {
  it.effect('prints one notice for a domain command when the cached verdict is behind', () =>
    withSandbox(({ home }) =>
      Effect.gen(function* () {
        const { VERSION } = yield* repoFacts;
        const root = yield* repoRoot;
        const main = (yield* Path).join(root, 'apps', 'cli', 'src', 'main.ts');
        yield* seedCache(home, {
          verdict: { state: 'behind', available: '9.9.9', basis: 'tag' },
        });

        const stale = yield* runScript(main, home, ['mode', 'pr', 'template']);

        Vitest.expect(stale.status).toBe(0);
        Vitest.expect(stale.stderr).toContain(`mf ${VERSION} is behind 9.9.9 in ${root}`);
        Vitest.expect(stale.stderr).toContain('README.md#update-or-repair');
        Vitest.expect(stale.stderr.trim().split('\n')).toHaveLength(1);
      }),
    ),
  );

  it.effect('keeps stdout byte-identical and leaves the exit code alone', () =>
    withSandbox(({ home, harness }) =>
      Effect.gen(function* () {
        const path = yield* Path;
        const currentHome = path.join(home, 'current');
        const staleHome = path.join(home, 'stale');
        yield* seedCache(currentHome, { verdict: { state: 'current' } });
        yield* seedCache(staleHome, {
          verdict: { state: 'behind', available: '9.9.9', basis: 'tag' },
        });

        const current = yield* runScript(harness, currentHome, ['list']);
        const stale = yield* runScript(harness, staleHome, ['list']);

        Vitest.expect(stale.stdout).toBe(current.stdout);
        Vitest.expect(stale.status).toBe(current.status);
        Vitest.expect(current.stderr).toBe('');
      }),
    ),
  );

  it.effect('stays silent when the verdict is unknown', () =>
    withSandbox(({ home, harness }) =>
      Effect.gen(function* () {
        yield* seedCache(home, { verdict: { state: 'unknown', reason: 'offline' } });

        const result = yield* runScript(harness, home, ['list']);

        Vitest.expect(result.stderr).toBe('');
        Vitest.expect(result.status).toBe(0);
      }),
    ),
  );

  it.effect('accepts --no-update-check on a packages command', () =>
    withSandbox(({ home }) =>
      Effect.gen(function* () {
        const root = yield* repoRoot;
        const main = (yield* Path).join(root, 'apps', 'cli', 'src', 'main.ts');
        yield* seedCache(home, {
          verdict: { state: 'behind', available: '9.9.9', basis: 'tag' },
        });

        const result = yield* runScript(main, home, ['packages', 'list', '--no-update-check']);

        Vitest.expect(result.status).toBe(0);
        Vitest.expect(result.stderr).toBe('');
      }),
    ),
  );

  it.effect('stamps the cache and stays silent on the next run', () =>
    withSandbox(({ home, harness }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path;
        const { TOPLEVEL, VERSION } = yield* repoFacts;
        yield* seedCache(home, {
          verdict: { state: 'behind', available: '9.9.9', basis: 'tag' },
        });

        const first = yield* runScript(harness, home, ['list']);
        const second = yield* runScript(harness, home, ['list']);

        Vitest.expect(first.stderr).toContain('is behind 9.9.9');
        Vitest.expect(second.stderr).toBe('');

        const parsed: unknown = fromJson(
          yield* fs.readFileString(path.join(home, 'montflow', 'version-check.json')),
        );

        // SAFETY: the CLI wrote this file; the assertion below reads one field.
        const cache = parsed as { notices: Record<string, number> };
        Vitest.expect(
          cache.notices[UpdateCheck.noticeKey('@montflow/cli', TOPLEVEL, VERSION)],
        ).toBeTypeOf('number');
      }),
    ),
  );

  it.effect("keeps a failing command's exit code and still prints the notice", () =>
    withSandbox(({ home, harness }) =>
      Effect.gen(function* () {
        const { VERSION } = yield* repoFacts;
        yield* seedCache(home, {
          verdict: { state: 'behind', available: '9.9.9', basis: 'tag' },
        });

        const result = yield* runScript(harness, home, ['fail']);

        Vitest.expect(result.status).not.toBe(0);
        Vitest.expect(result.stderr).toContain(`mf ${VERSION} is behind 9.9.9`);
      }),
    ),
  );
});

Vitest.describe('Cli.cliName runtime', () => {
  Vitest.it('maps @montflow/cli to mf and domain packages to mf <domain>', () => {
    Vitest.expect(Cli.cliName('@montflow/cli')).toBe('mf');
    Vitest.expect(Cli.cliName('@montflow/skills')).toBe('mf skills');
    Vitest.expect(Cli.cliName('@montflow/mode')).toBe('mf mode');
  });
});

Vitest.describe('UpdateCheck.shouldAnnounce runtime', () => {
  Vitest.it('skips identity, help, completion, and explicit opt-outs', () => {
    Vitest.expect(UpdateCheck.shouldAnnounce(['list'])).toBe(true);
    Vitest.expect(UpdateCheck.shouldAnnounce(['version'])).toBe(false);
    Vitest.expect(UpdateCheck.shouldAnnounce(['version', '--json'])).toBe(false);
    Vitest.expect(UpdateCheck.shouldAnnounce(['--version'])).toBe(false);
    Vitest.expect(UpdateCheck.shouldAnnounce(['--help'])).toBe(false);
    Vitest.expect(UpdateCheck.shouldAnnounce(['--completions=bash'])).toBe(false);
    Vitest.expect(UpdateCheck.shouldAnnounce(['list', '--no-update-check'])).toBe(false);
    Vitest.expect(UpdateCheck.shouldAnnounce(['--log-level', 'debug', 'version', '--json'])).toBe(
      false,
    );
  });
});

Vitest.describe('Cli.checkLine runtime', () => {
  Vitest.it.effect('renders each verdict and maps only behind to exit 1', () =>
    Effect.sync(() => {
      Vitest.expect(Cli.checkLine({ state: 'behind', available: '0.0.2', basis: 'tag' })).toBe(
        'behind 0.0.2',
      );
      Vitest.expect(Cli.checkLine({ state: 'current' })).toBe('current');
      Vitest.expect(Cli.checkLine({ state: 'ahead', available: '0.0.2' })).toBe('ahead of 0.0.2');
      Vitest.expect(Cli.checkLine({ state: 'unknown', reason: 'offline' })).toBe(
        'unknown: offline',
      );
      Vitest.expect(Cli.checkLine({ state: 'skipped', reason: 'ci' })).toBe('skipped: ci');
      Vitest.expect(Cli.checkExit({ state: 'behind', available: '0.0.2', basis: 'tag' })).toBe(1);
      Vitest.expect(Cli.checkExit({ state: 'current' })).toBe(0);
      Vitest.expect(Cli.checkExit({ state: 'unknown', reason: 'offline' })).toBe(0);
    }),
  );
});

Vitest.layer(NodeServices.layer)('notice anchors runtime', (it) => {
  it.effect('mf anchor exists in README.md', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path;
      const root = yield* repoRoot;
      const guide = yield* fs.readFileString(path.join(root, 'README.md'));

      Vitest.expect(guide, 'mf').toMatch(/^### Update or repair\s*$/m);
    }),
  );
});

Vitest.layer(NodeServices.layer)('version --check runtime', (it) => {
  it.effect('exits 0 when current and 1 when the local remote has a newer tag', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path;
      const root = yield* repoRoot;
      const main = path.join(root, 'apps', 'cli', 'src', 'main.ts');
      const { VERSION } = yield* repoFacts;
      const repo = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-check-remote-' });
      const home = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-check-home-' });

      yield* fs.writeFileString(path.join(repo, 'file.txt'), 'one\n');

      const git = (args: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          const result = yield* runProcess('git', args, { cwd: repo });

          if (result.status !== 0) return yield* Effect.die(new Error(result.stderr));

          return result.stdout.trim();
        });

      yield* git(['init', '-b', 'main']);
      yield* git(['add', '.']);
      yield* git(['-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-m', 'one']);
      yield* git(['tag', `@montflow/cli@${VERSION}`]);

      const current = yield* runScript(main, home, ['version', '--check', '--remote', repo]);
      Vitest.expect(current.status).toBe(0);
      Vitest.expect(current.stdout).toContain('current');

      yield* git(['tag', '@montflow/cli@9.9.9']);
      const behind = yield* runScript(main, home, ['version', '--check', '--remote', repo]);
      Vitest.expect(behind.status).toBe(1);
      Vitest.expect(behind.stdout).toContain('behind 9.9.9');
    }),
  );
});

Vitest.describe('Cli.checkExit runtime', () => {
  Vitest.it('treats diverged as an available update and everything else as current', () => {
    Vitest.expect(Cli.checkExit({ state: 'diverged', available: 'abc1234' })).toBe(1);
    Vitest.expect(Cli.checkLine({ state: 'diverged', available: 'abc1234' })).toBe(
      'diverged from abc1234',
    );
    Vitest.expect(Cli.noticeLine('mf', '0.0.1', 'abc1234', '/checkout', 'diverged')).toContain(
      'has diverged from abc1234',
    );
  });
});
