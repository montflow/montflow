import { NodeServices } from '@effect/platform-node';
import { Effect, Schema, Stream } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import * as Vitest from '@effect/vitest';
import * as UpdateCheck from '../index.js';

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/**
 * The tag prefix the update check parses must be the prefix changesets writes.
 *
 * This runs the installed `@changesets/cli tag` against a throwaway git
 * fixture, so neither side is a restatement of the other: changesets produces
 * the tag and `versionOfTag` parses it.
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

const changesetsBin = () =>
  Effect.gen(function* () {
    const path = yield* Path;

    const manifest = yield* path.fromFileUrl(
      new URL(import.meta.resolve('@changesets/cli/package.json')),
    );

    return path.join(path.dirname(manifest), 'bin.js');
  });

const git = (cwd: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const result = yield* runProcess('git', args, { cwd });

    if (result.status !== 0) return yield* Effect.die(new Error(result.stderr));

    return result.stdout.trim();
  });

Vitest.layer(NodeServices.layer)('UpdateCheck tag prefix runtime', (it) => {
  it.effect('parses the tag changesets produces for a package version', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-tag-prefix-' });

      yield* fs.makeDirectory(path.join(root, '.changeset'), { recursive: true });
      yield* fs.makeDirectory(path.join(root, 'packages', 'skills'), { recursive: true });
      yield* fs.writeFileString(
        path.join(root, 'package.json'),
        toJson({
          name: 'fixture',
          private: true,
          version: '0.0.0',
          workspaces: ['packages/*'],
        }),
      );
      yield* fs.writeFileString(
        path.join(root, 'packages', 'skills', 'package.json'),
        toJson({
          name: '@montflow/skills',
          private: true,
          version: '0.0.9',
        }),
      );
      yield* fs.writeFileString(
        path.join(root, '.changeset', 'config.json'),
        toJson({
          changelog: false,
          commit: false,
          fixed: [],
          linked: [],
          access: 'restricted',
          baseBranch: 'main',
          updateInternalDependencies: 'patch',
          ignore: [],
          privatePackages: { version: true, tag: true },
        }),
      );
      yield* git(root, ['init', '-b', 'main']);
      // Annotated tags need a committer identity; `-c user.*` on the
      // commit does not persist it to the repository.
      yield* git(root, ['config', 'user.name', 'Test']);
      yield* git(root, ['config', 'user.email', 'test@example.com']);
      yield* git(root, ['add', '.']);
      yield* git(root, ['-c', 'user.name=T', '-c', 'user.email=t@e', 'commit', '-m', 'fixture']);

      const tagged = yield* runProcess(process.execPath, [yield* changesetsBin(), 'tag'], {
        cwd: root,
      });

      Vitest.expect(tagged.status, tagged.stderr).toBe(0);

      const tags = (yield* git(root, ['tag', '--list'])).split('\n').filter(Boolean);

      Vitest.expect(tags).toContain('@montflow/skills@0.0.9');

      const tag = tags.find((candidate) => candidate.startsWith('@montflow/skills@')) ?? '';
      Vitest.expect(UpdateCheck.versionOfTag('@montflow/skills', `refs/tags/${tag}`)).toBe('0.0.9');
    }),
  );
});
