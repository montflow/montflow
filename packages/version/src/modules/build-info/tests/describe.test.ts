import { NodeServices } from '@effect/platform-node';
import { Effect, Schema, Stream } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import * as Vitest from '@effect/vitest';
import * as BuildInfo from '../index.js';

const toPrettyJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown, { space: 2 }));

/**
 * Identity against real repositories rather than a mocked git: the contract is
 * about what a checkout on disk actually says, and every degradation path
 * (missing manifest, non-git directory, generated binary identity) is a real
 * filesystem shape.
 */

/** One throwaway package directory. */
interface Sandbox {
  readonly root: string;
}

/** The exit status and decoded output of a finished child process. */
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

/**
 * Build a throwaway package directory and remove it afterwards. The root is
 * canonicalized: git reports the checkout's real path, and on macOS the temp
 * directory sits behind the `/var` -> `/private/var` symlink.
 */
const withSandbox = <A, E, R>(use: (sandbox: Sandbox) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-build-info-' });

    return yield* use({ root: yield* fs.realPath(dir) });
  });

/** Write a `package.json` with the given name and version. */
const writeManifest = (root: string, name: string, version: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;

    yield* fs.writeFileString(
      path.join(root, 'package.json'),
      `${toPrettyJson({ name, version })}\n`,
    );
  });

/** Run git in a directory and fail loudly when the fixture cannot be built. */
const git = (cwd: string, args: ReadonlyArray<string>, env?: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const result = yield* runProcess('git', args, env === undefined ? { cwd } : { cwd, env });

    if (result.status !== 0)
      return yield* Effect.die(new Error(`git ${args.join(' ')} failed: ${result.stderr}`));

    return result.stdout.trim();
  });

/** Initialise a repository with one commit holding `file`. */
const initRepo = (root: string, file: string, contents: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;

    yield* fs.writeFileString(path.join(root, file), contents);
    yield* git(root, ['init', '-b', 'main']);
    yield* git(root, ['add', '.']);
    yield* git(root, [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      'commit',
      '-m',
      'initial',
    ]);
  });

/** The identity effect with the Node platform layer every CLI provides. */
const identity = (packageRoot: string, env?: Readonly<Record<string, string | undefined>>) =>
  BuildInfo.describe({ packageRoot, env }).pipe(Effect.provide(NodeServices.layer));

Vitest.layer(NodeServices.layer)('BuildInfo.describe runtime', (it) => {
  it.effect('reports the package version and the checkout commit', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* writeManifest(sandbox.root, '@montflow/skills', '1.2.3');
        yield* initRepo(sandbox.root, 'SKILL.md', '# skill\n');
        const expected = yield* git(sandbox.root, ['rev-parse', 'HEAD']);

        const found = yield* identity(sandbox.root);

        Vitest.expect(found).toStrictEqual({
          name: '@montflow/skills',
          version: '1.2.3',
          commit: expected,
          dirty: false,
          ref: 'main',
          checkout: sandbox.root,
          source: 'package',
        });
      }),
    ),
  );

  it.effect('marks a checkout with an edited file dirty', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path;

        yield* writeManifest(sandbox.root, '@montflow/prompts', '0.4.0');
        yield* initRepo(sandbox.root, 'README.md', '# clean\n');
        yield* fs.writeFileString(path.join(sandbox.root, 'README.md'), '# edited\n');

        const found = yield* identity(sandbox.root);

        Vitest.expect(found.dirty).toBe(true);
      }),
    ),
  );

  it.effect('marks an untracked file dirty even when git config hides it', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path;

        const config = path.join(sandbox.root, 'gitconfig');
        yield* fs.writeFileString(config, '[status]\n  showUntrackedFiles = no\n');
        const packageRoot = path.join(sandbox.root, 'package');
        yield* fs.makeDirectory(packageRoot, { recursive: true });
        yield* writeManifest(packageRoot, '@montflow/skills', '1.2.3');
        yield* initRepo(packageRoot, 'SKILL.md', '# skill\n');
        yield* fs.writeFileString(path.join(packageRoot, 'notes.md'), '# untracked\n');

        const found = yield* identity(packageRoot, { GIT_CONFIG_GLOBAL: config });

        Vitest.expect(found.dirty).toBe(true);
      }),
    ),
  );

  it.effect('degrades to name, version, and checkout outside git', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* writeManifest(sandbox.root, '@montflow/prompts', '2.0.0');

        const found = yield* identity(sandbox.root);

        Vitest.expect(found.name).toBe('@montflow/prompts');
        Vitest.expect(found.version).toBe('2.0.0');
        Vitest.expect(found.checkout).toBe(sandbox.root);
        Vitest.expect(found.source).toBe('package');
        Vitest.expect('commit' in found).toBe(true);
        Vitest.expect(found.commit).toBeUndefined();
        Vitest.expect(found.dirty).toBeUndefined();
        Vitest.expect(found.ref).toBeUndefined();
      }),
    ),
  );

  it.effect('fails with a readable message when package.json is absent', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path;

        const nested = path.join(sandbox.root, 'nested');
        yield* fs.makeDirectory(nested, { recursive: true });

        const error = yield* identity(nested).pipe(Effect.flip);
        Vitest.expect(error.message).toContain('build-info: cannot read a package.json');
        Vitest.expect(error.message).toContain(nested);
      }),
    ),
  );

  it.effect('uses a generated identity without borrowing the enclosing checkout', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path;

        yield* initRepo(sandbox.root, 'README.md', '# repo\n');
        const packageRoot = path.join(sandbox.root, 'compiled');
        yield* fs.makeDirectory(packageRoot, { recursive: true });

        const found = yield* BuildInfo.describe({
          packageRoot,
          generated: { name: '@montflow/references', version: '3.1.0' },
        }).pipe(Effect.provide(NodeServices.layer));

        Vitest.expect(found).toStrictEqual({
          name: '@montflow/references',
          version: '3.1.0',
          source: 'generated',
        });
      }),
    ),
  );

  it.effect('ignores ambient GIT_DIR exported by the caller', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* writeManifest(sandbox.root, '@montflow/skills', '1.2.3');
        yield* initRepo(sandbox.root, 'SKILL.md', '# skill\n');
        const expected = yield* git(sandbox.root, ['rev-parse', 'HEAD']);

        const found = yield* identity(sandbox.root, { GIT_DIR: '.git' });

        Vitest.expect(found.commit).toBe(expected);
        Vitest.expect(found.checkout).toBe(sandbox.root);
        Vitest.expect(found.ref).toBe('main');
      }),
    ),
  );

  it.effect('ignores GIT_CEILING_DIRECTORIES from the caller', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* writeManifest(sandbox.root, '@montflow/skills', '1.2.3');
        yield* initRepo(sandbox.root, 'SKILL.md', '# skill\n');
        const expected = yield* git(sandbox.root, ['rev-parse', 'HEAD']);

        const found = yield* identity(sandbox.root, {
          GIT_CEILING_DIRECTORIES: sandbox.root,
        });

        Vitest.expect(found.commit).toBe(expected);
        Vitest.expect(found.checkout).toBe(sandbox.root);
      }),
    ),
  );

  it.effect('ignores an absolute GIT_DIR pointing at another repository', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path;

        const other = path.join(sandbox.root, 'other');
        const packageRoot = path.join(sandbox.root, 'package');
        yield* fs.makeDirectory(packageRoot, { recursive: true });
        yield* writeManifest(packageRoot, '@montflow/profiles', '1.0.0');
        yield* initRepo(packageRoot, 'profile.md', '# profile\n');
        yield* fs.makeDirectory(other, { recursive: true });
        yield* initRepo(other, 'other.md', '# other\n');
        const expected = yield* git(packageRoot, ['rev-parse', 'HEAD']);

        const found = yield* identity(packageRoot, {
          GIT_DIR: path.join(other, '.git'),
          GIT_WORK_TREE: other,
        });

        Vitest.expect(found.commit).toBe(expected);
        Vitest.expect(found.checkout).toBe(packageRoot);
      }),
    ),
  );

  it.effect('does not write the git index while reading identity', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path;

        yield* writeManifest(sandbox.root, '@montflow/profiles', '0.0.1');
        yield* initRepo(sandbox.root, 'profile.md', '# profile\n');
        yield* fs.writeFileString(path.join(sandbox.root, 'profile.md'), '# edited\n');
        const index = path.join(sandbox.root, '.git', 'index');

        const beforeBytes = yield* fs.readFile(index);
        const beforeStat = yield* fs.stat(index);

        yield* identity(sandbox.root);

        const afterBytes = yield* fs.readFile(index);
        const afterStat = yield* fs.stat(index);

        Vitest.expect(afterBytes).toStrictEqual(beforeBytes);
        Vitest.expect(afterStat.mtime).toStrictEqual(beforeStat.mtime);
      }),
    ),
  );
});
