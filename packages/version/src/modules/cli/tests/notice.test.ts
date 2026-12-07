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

  const TOPLEVEL = (yield* runProcess('git', ['rev-parse', '--show-toplevel'], {
    cwd: root,
  })).stdout.trim();

  const HEAD = (yield* runProcess('git', ['rev-parse', 'HEAD'], { cwd: root })).stdout.trim();

  const VERSION: string = Schema.decodeUnknownSync(
    Schema.fromJsonString(Schema.Struct({ version: Schema.String })),
  )(yield* fs.readFileString(path.join(root, 'packages/mf-skills/package.json'))).version;

  const KEY = UpdateCheck.cacheKey(
    '@montflow/skills',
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
                [UpdateCheck.noticeKey('@montflow/skills', TOPLEVEL, VERSION)]: seed.notifiedAt,
              },
            },
      )}\n`,
    );
  });

/** Run `mf-skills` with the given cache home. */
const runCli = (home: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const path = yield* Path;
    const root = yield* repoRoot;

    return yield* runProcess(
      'bun',
      ['run', path.join(root, 'packages/mf-skills/src/apps/cli/main.ts'), ...args],
      {
        cwd: root,
        env: {
          // oxlint-disable-next-line montflow/no-process-env -- the spawned binary needs the runner's PATH; only the cache home is overridden.
          ...process.env,
          CI: undefined,
          MONTFLOW_NO_UPDATE_CHECK: undefined,
          XDG_CACHE_HOME: home,
        },
      },
    );
  });

const runList = (home: string, workspace: string, extra: ReadonlyArray<string> = []) =>
  runCli(home, ['list', '--dir', workspace, ...extra]);

/** One throwaway cache home + workspace. */
const withSandbox = <A, E, R>(
  use: (sandbox: { home: string; workspace: string }) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-notice-' });
    const home = path.join(root, 'home');
    const workspace = path.join(root, 'workspace');
    yield* fs.makeDirectory(home, { recursive: true });
    yield* fs.makeDirectory(workspace, { recursive: true });

    return yield* use({ home, workspace });
  });

Vitest.layer(NodeServices.layer)('cli update notice runtime', (it) => {
  it.effect('prints one line when the cached verdict is behind', () =>
    withSandbox(({ home, workspace }) =>
      Effect.gen(function* () {
        const { VERSION } = yield* repoFacts;
        const root = yield* repoRoot;
        yield* seedCache(home, {
          verdict: { state: 'behind', available: '9.9.9', basis: 'tag' },
        });

        const stale = yield* runList(home, workspace);

        Vitest.expect(stale.status).toBe(0);
        Vitest.expect(stale.stderr).toContain(`mf-skills ${VERSION} is behind 9.9.9 in ${root}`);
        Vitest.expect(stale.stderr).toContain('guides/updating.md#mf-skills');
        Vitest.expect(stale.stderr.trim().split('\n')).toHaveLength(1);
      }),
    ),
  );

  it.effect('keeps stdout byte-identical and leaves the exit code alone', () =>
    withSandbox(({ home, workspace }) =>
      Effect.gen(function* () {
        const path = yield* Path;
        const currentHome = path.join(home, 'current');
        const staleHome = path.join(home, 'stale');
        yield* seedCache(currentHome, { verdict: { state: 'current' } });
        yield* seedCache(staleHome, {
          verdict: { state: 'behind', available: '9.9.9', basis: 'tag' },
        });

        const current = yield* runList(currentHome, workspace);
        const stale = yield* runList(staleHome, workspace);

        Vitest.expect(stale.stdout).toBe(current.stdout);
        Vitest.expect(stale.status).toBe(current.status);
        Vitest.expect(current.stderr).toBe('');
      }),
    ),
  );

  it.effect('stays silent when the verdict is unknown', () =>
    withSandbox(({ home, workspace }) =>
      Effect.gen(function* () {
        yield* seedCache(home, { verdict: { state: 'unknown', reason: 'offline' } });

        const result = yield* runList(home, workspace);

        Vitest.expect(result.stderr).toBe('');
        Vitest.expect(result.status).toBe(0);
      }),
    ),
  );

  it.effect('accepts --no-update-check and stays silent', () =>
    withSandbox(({ home, workspace }) =>
      Effect.gen(function* () {
        yield* seedCache(home, {
          verdict: { state: 'behind', available: '9.9.9', basis: 'tag' },
        });

        const result = yield* runList(home, workspace, ['--no-update-check']);

        Vitest.expect(result.status).toBe(0);
        Vitest.expect(result.stderr).toBe('');
      }),
    ),
  );

  it.effect('stamps the cache and stays silent on the next run', () =>
    withSandbox(({ home, workspace }) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path;
        const { TOPLEVEL, VERSION } = yield* repoFacts;
        yield* seedCache(home, {
          verdict: { state: 'behind', available: '9.9.9', basis: 'tag' },
        });

        const first = yield* runList(home, workspace);
        const second = yield* runList(home, workspace);

        Vitest.expect(first.stderr).toContain('is behind 9.9.9');
        Vitest.expect(second.stderr).toBe('');

        const parsed: unknown = fromJson(
          yield* fs.readFileString(path.join(home, 'montflow', 'version-check.json')),
        );

        // SAFETY: the CLI wrote this file; the assertion below reads one field.
        const cache = parsed as { notices: Record<string, number> };
        Vitest.expect(
          cache.notices[UpdateCheck.noticeKey('@montflow/skills', TOPLEVEL, VERSION)],
        ).toBeTypeOf('number');
      }),
    ),
  );

  it.effect("keeps a failing command's exit code and still prints the notice", () =>
    withSandbox(({ home, workspace }) =>
      Effect.gen(function* () {
        const { VERSION } = yield* repoFacts;
        yield* seedCache(home, {
          verdict: { state: 'behind', available: '9.9.9', basis: 'tag' },
        });

        const result = yield* runCli(home, ['show', 'missing', '--dir', workspace]);

        Vitest.expect(result.status).not.toBe(0);
        Vitest.expect(result.stderr).toContain(`mf-skills ${VERSION} is behind 9.9.9`);
      }),
    ),
  );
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
  it.effect('every CLI anchor exists in guides/updating.md', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path;
      const root = yield* repoRoot;
      const guide = yield* fs.readFileString(path.join(root, 'guides/updating.md'));

      for (const cli of ['mf-skills', 'mf-prompts', 'mf-profiles', 'mf-mode']) {
        Vitest.expect(guide, cli).toContain(`## ${cli}`);
      }
    }),
  );
});

Vitest.layer(NodeServices.layer)('version --check runtime', (it) => {
  it.effect('exits 0 when current and 1 when the local remote has a newer tag', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path;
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
      yield* git(['tag', `@montflow/skills@${VERSION}`]);

      const current = yield* runCli(home, ['version', '--check', '--remote', repo]);
      Vitest.expect(current.status).toBe(0);
      Vitest.expect(current.stdout).toContain('current');

      yield* git(['tag', '@montflow/skills@9.9.9']);
      const behind = yield* runCli(home, ['version', '--check', '--remote', repo]);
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
    Vitest.expect(
      Cli.noticeLine('mf-skills', '0.0.1', 'abc1234', '/checkout', 'diverged'),
    ).toContain('has diverged from abc1234');
  });
});
