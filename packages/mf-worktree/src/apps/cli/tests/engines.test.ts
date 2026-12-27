import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Schema } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import { CONFIG_FILE } from '@montflow/cli';
import { Engines } from '../index.js';

/** A temp repo with a package.json and, when given, a config.json. */
const repoWith = (config?: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-worktree-engines-' });
    yield* fs.writeFileString(path.join(root, 'package.json'), '{}\n');

    if (config !== undefined) {
      yield* fs.makeDirectory(path.join(root, '.agents/@montflow'), { recursive: true });
      yield* fs.writeFileString(path.join(root, CONFIG_FILE), config);
    }

    return root;
  });

const configRow = (root: string) =>
  Engines.verify(root).pipe(Effect.map((rows) => rows.find((row) => row.check === 'config')));

Vitest.layer(NodeServices.layer)('worktree snatch', (it) => {
  it.effect('extends existing Antigravity trust once and preserves the other settings', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const root = yield* repoWith();
      const home = path.join(root, 'home');
      const settingsDir = path.join(home, '.gemini', 'antigravity-cli');
      const settingsFile = path.join(settingsDir, 'settings.json');
      const worktree = path.join(root, 'worktree');

      const git = (args: ReadonlyArray<string>) =>
        spawner.spawn(ChildProcess.make('git', args, { cwd: root })).pipe(
          Effect.flatMap((handle) => handle.exitCode),
          Effect.scoped,
          Effect.map((code) => Vitest.expect(code, `git ${args.join(' ')}`).toBe(0)),
        );

      yield* git(['init', '--quiet']);
      yield* git([
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.com',
        '-c',
        'commit.gpgsign=false',
        'commit',
        '--quiet',
        '--allow-empty',
        '-m',
        'fixture',
      ]);
      yield* git(['worktree', 'add', '--quiet', '--detach', worktree]);
      const cwd = yield* fs.realPath(worktree);
      const snatch = Engines.snatch({ cwd, home, nested: false });

      yield* snatch;
      Vitest.expect(yield* fs.exists(settingsFile)).toBe(false);

      const otherWorktree = path.join(root, 'another-worktree');
      const initial = { modelProvider: 'gemini', trustedWorkspaces: [otherWorktree] };
      const json = Schema.fromJsonString(Schema.Json);
      yield* fs.makeDirectory(settingsDir, { recursive: true });
      yield* fs.writeFileString(settingsFile, Schema.encodeSync(json)(initial));

      const first = yield* snatch;
      Vitest.expect(first).toContainEqual({
        step: 'trust',
        target: cwd,
        outcome: 'trusted',
        detail: 'Antigravity folder trust set for this worktree',
      });
      const trusted = yield* fs.readFileString(settingsFile);
      Vitest.expect(Schema.decodeUnknownSync(json)(trusted)).toEqual({
        ...initial,
        trustedWorkspaces: [otherWorktree, cwd],
      });

      yield* fs.utimes(settingsFile, 0, 0);
      const { mtime } = yield* fs.stat(settingsFile);
      const repeat = yield* snatch;
      Vitest.expect(repeat).toContainEqual({
        step: 'trust',
        target: cwd,
        outcome: 'kept',
        detail: 'Antigravity folder trust already set',
      });
      Vitest.expect(yield* fs.readFileString(settingsFile)).toBe(trusted);
      Vitest.expect((yield* fs.stat(settingsFile)).mtime).toEqual(mtime);
    }).pipe(Effect.scoped),
  );
});

Vitest.layer(NodeServices.layer)('worktree verify', (it) => {
  it.effect('reads the worktree key of config.json', () =>
    Effect.gen(function* () {
      Vitest.expect(yield* configRow(yield* repoWith())).toEqual({
        check: 'config',
        status: 'ok',
        target: CONFIG_FILE,
        detail: 'no worktree key; nothing to copy or set up',
      });

      const valid = yield* repoWith('{ "worktree": { "copy": [".env"] } }');

      Vitest.expect((yield* configRow(valid))?.detail).toBe('valid');
    }).pipe(Effect.scoped),
  );

  it.effect('reports an unsafe copy entry or an undecodable config as invalid', () =>
    Effect.gen(function* () {
      const unsafe = yield* configRow(
        yield* repoWith('{ "worktree": { "copy": [".env", "../outside"] } }'),
      );

      Vitest.expect(unsafe?.status).toBe('invalid');
      Vitest.expect(unsafe?.detail).toContain('copy entry "../outside": path escapes the worktree');

      const emptyStep = yield* configRow(yield* repoWith('{ "worktree": { "setup": [[]] } }'));

      Vitest.expect(emptyStep?.status).toBe('invalid');
      Vitest.expect(emptyStep?.detail).toContain('["worktree"]["setup"][0]');
    }).pipe(Effect.scoped),
  );
});
