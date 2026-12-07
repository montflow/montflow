import { NodeServices } from '@effect/platform-node';
import { Deferred, Duration, Effect, Fiber, Schema, Stream } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import { TestClock } from 'effect/testing';
import * as Vitest from '@effect/vitest';
import * as UpdateCheck from '../index.js';

const fromJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/**
 * The check against a stubbed remote, never the network.
 *
 * `Probe` is the process boundary: every test supplies its own ref list or
 * failure, and cache assertions age the real JSON file on disk so the expiry
 * rule is proven rather than inferred.
 */

const MANIFEST = {
  packageName: '@montflow/skills',
  checkout: '/checkout',
  currentCommit: 'a'.repeat(40),
};

const tag = (version: string): UpdateCheck.RemoteRef => ({
  name: `refs/tags/@montflow/skills@${version}`,
  commit: 'b'.repeat(40),
});

const mainRef = (commit: string): UpdateCheck.RemoteRef => ({
  name: 'refs/heads/main',
  commit,
});

/** A probe that answers once per call and counts them. */
const fakeProbe = (answer: Effect.Effect<ReadonlyArray<UpdateCheck.RemoteRef>, string>) => {
  let calls = 0;

  const probe: UpdateCheck.Probe = {
    refs: () =>
      Effect.sync(() => {
        calls += 1;
      }).pipe(Effect.andThen(answer)),
  };

  return { probe, calls: () => calls };
};

/** One throwaway cache directory, with its files resolved through the Path service. */
interface CacheDir {
  /** The default `version-check.json` inside the directory. */
  readonly file: string;
  /** Another file inside the same directory. */
  readonly at: (name: string) => string;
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

/** Run git for a fixture and fail loudly when the fixture cannot be built. */
const git = (cwd: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const result = yield* runProcess('git', args, { cwd });

    if (result.status !== 0)
      return yield* Effect.die(new Error(`git ${args.join(' ')} failed: ${result.stderr}`));

    return result.stdout.trim();
  });

/** One throwaway cache directory. */
const withCache = <A, E, R>(use: (cache: CacheDir) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-update-check-' });
    const at = (name: string) => path.join(dir, name);

    return yield* use({ file: at('version-check.json'), at });
  });

const run = (options: UpdateCheck.CheckOptions) =>
  UpdateCheck.check(options).pipe(Effect.provide(NodeServices.layer));

/** The TTL stored for one package+checkout entry, read from the file on disk. */
const ttlOf = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const parsed: unknown = fromJson(yield* fs.readFileString(file));

    // SAFETY: the check writes this exact shape; a malformed cache yields an
    // undefined TTL and fails the assertion instead of being trusted.
    const cache = parsed as {
      entries: Record<string, { checkedAt: number; expiresAt: number }>;
    };

    const entry =
      cache.entries[
        UpdateCheck.cacheKey(
          MANIFEST.packageName,
          MANIFEST.checkout,
          '0.0.1',
          MANIFEST.currentCommit,
          UpdateCheck.DEFAULT_REMOTE,
        )
      ];

    return entry === undefined ? undefined : entry.expiresAt - entry.checkedAt;
  });

/** A real repository with two commits; both SHAs are exposed to the test. */
const withRepo = <A, E, R>(
  use: (repo: { root: string; first: string; second: string }) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-update-repo-' });
    yield* fs.writeFileString(path.join(root, 'file.txt'), 'one\n');
    yield* git(root, ['init', '-b', 'main']);
    yield* git(root, ['add', '.']);
    yield* git(root, [
      '-c',
      'user.name=T',
      '-c',
      'user.email=t@example.com',
      'commit',
      '-m',
      'one',
    ]);
    const first = yield* git(root, ['rev-parse', 'HEAD']);
    yield* fs.writeFileString(path.join(root, 'file.txt'), 'two\n');
    yield* git(root, ['add', '.']);
    yield* git(root, [
      '-c',
      'user.name=T',
      '-c',
      'user.email=t@example.com',
      'commit',
      '-m',
      'two',
    ]);
    const second = yield* git(root, ['rev-parse', 'HEAD']);

    return yield* use({ root, first, second });
  });

Vitest.describe('UpdateCheck.compareSemVer runtime', () => {
  Vitest.it('orders releases and prereleases', () => {
    Vitest.expect(UpdateCheck.compareSemVer('1.2.3', '1.2.3')).toBe(0);
    Vitest.expect(UpdateCheck.compareSemVer('1.2.3', '1.2.4')).toBeLessThan(0);
    Vitest.expect(UpdateCheck.compareSemVer('2.0.0', '1.9.9')).toBeGreaterThan(0);
    Vitest.expect(UpdateCheck.compareSemVer('1.0.0-rc.1', '1.0.0')).toBeLessThan(0);
    Vitest.expect(UpdateCheck.compareSemVer('1.0.0-rc.2', '1.0.0-rc.1')).toBeGreaterThan(0);
  });
});

Vitest.layer(NodeServices.layer)('UpdateCheck.check runtime', (it) => {
  it.effect('reports behind when the newest tag is newer', () =>
    withCache((cache) =>
      Effect.gen(function* () {
        const fake = fakeProbe(Effect.succeed([tag('0.0.2')]));

        const result = yield* run({
          ...MANIFEST,
          currentVersion: '0.0.1',
          cacheFile: cache.file,
          probe: fake.probe,
        });

        Vitest.expect(result).toStrictEqual({
          verdict: { state: 'behind', available: '0.0.2', basis: 'tag' },
          cached: false,
        });
        Vitest.expect(fake.calls()).toBe(1);
      }),
    ),
  );

  it.effect('reports current when the newest tag matches', () =>
    withCache((cache) =>
      Effect.gen(function* () {
        const fake = fakeProbe(Effect.succeed([tag('0.0.1'), tag('0.0.0')]));

        const result = yield* run({
          ...MANIFEST,
          currentVersion: '0.0.1',
          cacheFile: cache.file,
          probe: fake.probe,
        });

        Vitest.expect(result.verdict).toStrictEqual({ state: 'current' });
      }),
    ),
  );

  it.effect('reports ahead when the running version is newer than the newest tag', () =>
    withCache((cache) =>
      Effect.gen(function* () {
        const fake = fakeProbe(Effect.succeed([tag('0.0.2')]));

        const result = yield* run({
          ...MANIFEST,
          currentVersion: '0.0.3',
          cacheFile: cache.file,
          probe: fake.probe,
        });

        Vitest.expect(result.verdict).toStrictEqual({ state: 'ahead', available: '0.0.2' });
      }),
    ),
  );

  it.effect('reports unknown when the probe fails', () =>
    withCache((cache) =>
      Effect.gen(function* () {
        const fake = fakeProbe(Effect.fail('dns failure'));

        const result = yield* run({
          ...MANIFEST,
          currentVersion: '0.0.1',
          cacheFile: cache.file,
          probe: fake.probe,
        });

        Vitest.expect(result.verdict).toStrictEqual({ state: 'unknown', reason: 'dns failure' });
      }),
    ),
  );

  it.effect('falls back to the main commit when no tag matches', () =>
    withCache((cache) =>
      withRepo((repo) =>
        Effect.gen(function* () {
          const different = fakeProbe(Effect.succeed([mainRef(repo.second)]));

          const changed = yield* run({
            packageName: MANIFEST.packageName,
            checkout: repo.root,
            currentCommit: repo.first,
            currentVersion: '0.0.1',
            cacheFile: cache.file,
            probe: different.probe,
          });

          Vitest.expect(changed.verdict).toStrictEqual({
            state: 'behind',
            available: repo.second.slice(0, 7),
            basis: 'commit',
            commit: repo.second,
          });

          const same = fakeProbe(Effect.succeed([mainRef(repo.second)]));

          const current = yield* run({
            packageName: MANIFEST.packageName,
            checkout: repo.root,
            currentCommit: repo.second,
            currentVersion: '0.0.1',
            cacheFile: cache.at('second.json'),
            probe: same.probe,
          });

          Vitest.expect(current.verdict).toStrictEqual({ state: 'current' });
        }),
      ),
    ),
  );

  it.effect('serves a second check from the cache without probing', () =>
    withCache((cache) =>
      Effect.gen(function* () {
        const fake = fakeProbe(Effect.succeed([tag('0.0.2')]));

        const options: UpdateCheck.CheckOptions = {
          ...MANIFEST,
          currentVersion: '0.0.1',
          cacheFile: cache.file,
          probe: fake.probe,
        };

        yield* run(options);
        const second = yield* run(options);

        Vitest.expect(second.cached).toBe(true);
        Vitest.expect(second.verdict).toStrictEqual({
          state: 'behind',
          available: '0.0.2',
          basis: 'tag',
        });
        Vitest.expect(fake.calls()).toBe(1);
      }),
    ),
  );

  it.effect('honours a 24-hour success lifetime and a 1-hour failure lifetime', () =>
    withCache((cache) =>
      Effect.gen(function* () {
        const successFile = cache.at('success.json');
        const success = fakeProbe(Effect.succeed([tag('0.0.2')]));
        yield* run({
          ...MANIFEST,
          currentVersion: '0.0.1',
          cacheFile: successFile,
          probe: success.probe,
        });
        Vitest.expect(yield* ttlOf(successFile)).toBe(UpdateCheck.SUCCESS_TTL_MS);

        const failureFile = cache.at('failure.json');
        const failure = fakeProbe(Effect.fail('offline'));
        yield* run({
          ...MANIFEST,
          currentVersion: '0.0.1',
          cacheFile: failureFile,
          probe: failure.probe,
        });
        Vitest.expect(yield* ttlOf(failureFile)).toBe(UpdateCheck.FAILURE_TTL_MS);
      }),
    ),
  );

  it.effect('re-probes once the on-disk cache entry has expired', () =>
    withCache((cache) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const fake = fakeProbe(Effect.succeed([tag('0.0.2')]));
        const file = cache.file;

        const options: UpdateCheck.CheckOptions = {
          ...MANIFEST,
          currentVersion: '0.0.1',
          cacheFile: file,
          probe: fake.probe,
        };

        yield* run(options);

        const parsed: unknown = fromJson(yield* fs.readFileString(file));

        // SAFETY: the check wrote this shape; the test deliberately ages it.
        const cacheFile = parsed as {
          schemaVersion: number;
          entries: Record<string, { checkedAt: number; expiresAt: number }>;
        };

        const key = UpdateCheck.cacheKey(
          MANIFEST.packageName,
          MANIFEST.checkout,
          '0.0.1',
          MANIFEST.currentCommit,
          UpdateCheck.DEFAULT_REMOTE,
        );

        const entry = cacheFile.entries[key] ?? { checkedAt: 0, expiresAt: 0 };
        yield* fs.writeFileString(
          file,
          toJson({
            ...cacheFile,
            entries: { [key]: { ...entry, checkedAt: 0, expiresAt: 0 } },
          }),
        );

        const second = yield* run(options);

        Vitest.expect(second.cached).toBe(false);
        Vitest.expect(fake.calls()).toBe(2);
      }),
    ),
  );

  it.effect('force bypasses the cache', () =>
    withCache((cache) =>
      Effect.gen(function* () {
        const fake = fakeProbe(Effect.succeed([tag('0.0.2')]));

        const options: UpdateCheck.CheckOptions = {
          ...MANIFEST,
          currentVersion: '0.0.1',
          cacheFile: cache.file,
          probe: fake.probe,
        };

        yield* run(options);
        const forced = yield* run({ ...options, force: true });

        Vitest.expect(forced.cached).toBe(false);
        Vitest.expect(fake.calls()).toBe(2);
      }),
    ),
  );

  it.effect('keys the cache by package and checkout', () =>
    withCache((cache) =>
      Effect.gen(function* () {
        const fake = fakeProbe(Effect.succeed([tag('0.0.2')]));
        yield* run({
          ...MANIFEST,
          currentVersion: '0.0.1',
          cacheFile: cache.file,
          probe: fake.probe,
        });
        yield* run({
          ...MANIFEST,
          checkout: '/other-checkout',
          currentVersion: '0.0.1',
          cacheFile: cache.file,
          probe: fake.probe,
        });

        Vitest.expect(fake.calls()).toBe(2);
      }),
    ),
  );

  it.effect('skips without probing for every opt-out', () =>
    withCache((cache) =>
      Effect.gen(function* () {
        const fake = fakeProbe(Effect.succeed([tag('0.0.2')]));

        const base: UpdateCheck.CheckOptions = {
          ...MANIFEST,
          currentVersion: '0.0.1',
          cacheFile: cache.file,
          probe: fake.probe,
        };

        const env = yield* run({ ...base, env: { MONTFLOW_NO_UPDATE_CHECK: '1' } });
        const ci = yield* run({ ...base, env: { CI: 'true' } });
        const flag = yield* run({ ...base, args: ['version', '--no-update-check'] });

        Vitest.expect(env.verdict).toStrictEqual({ state: 'skipped', reason: 'env' });
        Vitest.expect(ci.verdict).toStrictEqual({ state: 'skipped', reason: 'ci' });
        Vitest.expect(flag.verdict).toStrictEqual({ state: 'skipped', reason: 'flag' });
        Vitest.expect(fake.calls()).toBe(0);
      }),
    ),
  );

  it.effect('times out after two seconds and reports unknown', () =>
    withCache((cache) =>
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();

        const probe: UpdateCheck.Probe = {
          refs: () => Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never)),
        };

        const fiber = yield* Effect.forkChild(
          run({
            ...MANIFEST,
            currentVersion: '0.0.1',
            cacheFile: cache.file,
            probe,
          }),
        );

        // The probe signalling proves the two-second timeout is armed; advancing
        // before that loses the race on a cold CI worker.
        yield* Deferred.await(started);
        yield* TestClock.adjust(Duration.seconds(2));
        const result = yield* Fiber.join(fiber);

        Vitest.expect(result.verdict).toStrictEqual({
          state: 'unknown',
          reason: `probe timed out after ${UpdateCheck.PROBE_TIMEOUT_MS}ms`,
        });
        Vitest.expect(yield* ttlOf(cache.file)).toBe(UpdateCheck.FAILURE_TTL_MS);
      }),
    ),
  );
});

Vitest.layer(NodeServices.layer)('UpdateCheck.defaultProbe runtime', (it) => {
  it.effect('reads tags and main from a local repository in one request', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path;
      const repo = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-update-probe-' });

      yield* fs.writeFileString(path.join(repo, 'file.txt'), 'one\n');
      yield* git(repo, ['init', '-b', 'main']);
      yield* git(repo, ['add', '.']);
      yield* git(repo, [
        '-c',
        'user.name=T',
        '-c',
        'user.email=t@example.com',
        'commit',
        '-m',
        'one',
      ]);
      yield* git(repo, ['tag', '@montflow/skills@0.0.2']);

      const refs = yield* UpdateCheck.defaultProbe.refs({
        remote: repo,
        packageName: '@montflow/skills',
      });

      Vitest.expect(refs.map((ref) => ref.name)).toContain('refs/tags/@montflow/skills@0.0.2');
      Vitest.expect(refs.map((ref) => ref.name)).toContain('refs/heads/main');
    }),
  );

  it.effect('reports a non-zero git exit instead of an empty ref list', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path;
      const scratch = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-update-missing-' });

      const reason = yield* UpdateCheck.defaultProbe
        .refs({
          remote: path.join(scratch, 'does-not-exist-montflow'),
          packageName: '@montflow/skills',
        })
        .pipe(Effect.flip);

      Vitest.expect(reason).toContain('git ls-remote exited');
    }),
  );
});

Vitest.layer(NodeServices.layer)('UpdateCheck commit fallback runtime', (it) => {
  it.effect('reports ahead when the local commit is not an ancestor of main', () =>
    withCache((cache) =>
      withRepo((repo) =>
        Effect.gen(function* () {
          const fake = fakeProbe(Effect.succeed([mainRef(repo.first)]));

          const result = yield* run({
            packageName: MANIFEST.packageName,
            checkout: repo.root,
            currentCommit: repo.second,
            currentVersion: '0.0.1',
            cacheFile: cache.file,
            probe: fake.probe,
          });

          Vitest.expect(result.verdict).toStrictEqual({
            state: 'ahead',
            available: repo.first.slice(0, 7),
          });
        }),
      ),
    ),
  );

  it.effect('reports behind when the local commit is an ancestor of main', () =>
    withCache((cache) =>
      withRepo((repo) =>
        Effect.gen(function* () {
          const fake = fakeProbe(Effect.succeed([mainRef(repo.second)]));

          const result = yield* run({
            packageName: MANIFEST.packageName,
            checkout: repo.root,
            currentCommit: repo.first,
            currentVersion: '0.0.1',
            cacheFile: cache.file,
            probe: fake.probe,
          });

          Vitest.expect(result.verdict).toStrictEqual({
            state: 'behind',
            available: repo.second.slice(0, 7),
            basis: 'commit',
            commit: repo.second,
          });
        }),
      ),
    ),
  );
});

Vitest.layer(NodeServices.layer)('UpdateCheck cache hygiene runtime', (it) => {
  it.effect('drops expired entries on write', () =>
    withCache((cache) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const file = cache.file;

        const key = UpdateCheck.cacheKey(
          MANIFEST.packageName,
          MANIFEST.checkout,
          '0.0.1',
          MANIFEST.currentCommit,
          UpdateCheck.DEFAULT_REMOTE,
        );

        yield* fs.writeFileString(
          file,
          toJson({
            schemaVersion: 1,
            entries: {
              stale: { checkedAt: 0, expiresAt: 0, verdict: { state: 'current' } },
              [key]: { checkedAt: 0, expiresAt: 0, verdict: { state: 'current' } },
            },
          }),
        );
        const fake = fakeProbe(Effect.succeed([tag('0.0.2')]));
        yield* run({
          ...MANIFEST,
          currentVersion: '0.0.1',
          cacheFile: file,
          probe: fake.probe,
        });

        const parsed: unknown = fromJson(yield* fs.readFileString(file));
        // SAFETY: written by `check`; the assertion below checks the key set.
        const cacheFile = parsed as { entries: Record<string, { checkedAt: number }> };
        Vitest.expect(Object.keys(cacheFile.entries)).toStrictEqual([key]);
      }),
    ),
  );

  it.effect('keeps the notice stamp across a forced refresh', () =>
    withCache((cache) =>
      Effect.gen(function* () {
        const fake = fakeProbe(Effect.succeed([tag('0.0.2')]));

        const options: UpdateCheck.CheckOptions = {
          ...MANIFEST,
          currentVersion: '0.0.1',
          cacheFile: cache.file,
          probe: fake.probe,
        };

        yield* run(options);

        const first = yield* UpdateCheck.claimNotice({
          packageName: MANIFEST.packageName,
          currentVersion: '0.0.1',
          checkout: MANIFEST.checkout,
          cacheFile: cache.file,
        });

        yield* run({ ...options, force: true });

        const second = yield* UpdateCheck.claimNotice({
          packageName: MANIFEST.packageName,
          currentVersion: '0.0.1',
          checkout: MANIFEST.checkout,
          cacheFile: cache.file,
        });

        Vitest.expect(first).toBe(true);
        Vitest.expect(second).toBe(false);
      }),
    ),
  );
});

Vitest.layer(NodeServices.layer)('UpdateCheck diverged and stale-remote runtime', (it) => {
  it.effect('reports diverged when both sides moved', () =>
    withCache((cache) =>
      withRepo((repo) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem;
          const path = yield* Path;
          yield* git(repo.root, ['checkout', '-b', 'side', repo.first]);
          yield* fs.writeFileString(path.join(repo.root, 'side.txt'), 'side\n');
          yield* git(repo.root, ['add', '.']);
          yield* git(repo.root, [
            '-c',
            'user.name=T',
            '-c',
            'user.email=t@example.com',
            'commit',
            '-m',
            'side',
          ]);
          const side = yield* git(repo.root, ['rev-parse', 'HEAD']);
          const fake = fakeProbe(Effect.succeed([mainRef(repo.second)]));

          const result = yield* run({
            packageName: MANIFEST.packageName,
            checkout: repo.root,
            currentCommit: side,
            currentVersion: '0.0.1',
            cacheFile: cache.file,
            probe: fake.probe,
          });

          Vitest.expect(result.verdict).toStrictEqual({
            state: 'diverged',
            available: repo.second.slice(0, 7),
          });
        }),
      ),
    ),
  );

  it.effect('reports behind when the remote moved but its commit is not fetched', () =>
    withCache((cache) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path;
        const origin = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-origin-' });
        const clone = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-clone-' });

        yield* fs.writeFileString(path.join(origin, 'file.txt'), 'one\n');
        yield* git(origin, ['init', '-b', 'main']);
        yield* git(origin, ['add', '.']);
        yield* git(origin, [
          '-c',
          'user.name=T',
          '-c',
          'user.email=t@example.com',
          'commit',
          '-m',
          'one',
        ]);
        yield* fs.writeFileString(path.join(origin, 'file.txt'), 'two\n');
        yield* git(origin, ['add', '.']);
        yield* git(origin, [
          '-c',
          'user.name=T',
          '-c',
          'user.email=t@example.com',
          'commit',
          '-m',
          'two',
        ]);
        yield* git(clone, ['clone', origin, '.']);
        const current = yield* git(clone, ['rev-parse', 'HEAD']);
        yield* fs.writeFileString(path.join(origin, 'file.txt'), 'three\n');
        yield* git(origin, ['add', '.']);
        yield* git(origin, [
          '-c',
          'user.name=T',
          '-c',
          'user.email=t@example.com',
          'commit',
          '-m',
          'three',
        ]);
        const remote = yield* git(origin, ['rev-parse', 'HEAD']);
        const fake = fakeProbe(Effect.succeed([mainRef(remote)]));

        const result = yield* run({
          packageName: MANIFEST.packageName,
          checkout: clone,
          currentCommit: current,
          currentVersion: '0.0.1',
          cacheFile: cache.file,
          probe: fake.probe,
        });

        Vitest.expect(result.verdict).toStrictEqual({
          state: 'behind',
          available: remote.slice(0, 7),
          basis: 'commit',
          commit: remote,
        });
      }),
    ),
  );
});

Vitest.layer(NodeServices.layer)('UpdateCheck cache invalidation runtime', (it) => {
  it.effect('misses when the version, commit, or remote changes', () =>
    withCache((cache) =>
      Effect.gen(function* () {
        const fake = fakeProbe(Effect.succeed([tag('0.0.2')]));
        const file = cache.file;

        const base: UpdateCheck.CheckOptions = {
          ...MANIFEST,
          currentVersion: '0.0.1',
          cacheFile: file,
          probe: fake.probe,
        };

        yield* run(base);
        yield* run({ ...base, currentVersion: '0.0.2' });
        yield* run({ ...base, currentVersion: '0.0.1', currentCommit: 'd'.repeat(40) });
        yield* run({ ...base, remote: 'https://example.com/other.git' });

        Vitest.expect(fake.calls()).toBe(4);
      }),
    ),
  );

  it.effect('keeps the notice stamp when the commit changes', () =>
    withCache((cache) =>
      Effect.gen(function* () {
        const claim = (commit: string) =>
          UpdateCheck.claimNotice({
            packageName: MANIFEST.packageName,
            currentVersion: '0.0.1',
            currentCommit: commit,
            checkout: MANIFEST.checkout,
            cacheFile: cache.file,
          });

        Vitest.expect(yield* claim(MANIFEST.currentCommit)).toBe(true);
        Vitest.expect(yield* claim('d'.repeat(40))).toBe(false);
      }),
    ),
  );
});
