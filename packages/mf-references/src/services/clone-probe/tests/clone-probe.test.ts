import { NodeServices } from '@effect/platform-node';
import { Effect, FileSystem, Layer, Path, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import * as Vitest from '@effect/vitest';
import { CloneProbe, Git, Reference } from '../../../index.js';

const nodeLive = NodeServices.layer;

const Live = CloneProbe.Default.pipe(Layer.provideMerge(Git.Default), Layer.provideMerge(nodeLive));

/** Run git in `cwd`, failing on a non-zero exit. */
const git = (cwd: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const child = yield* spawner.spawn(
      ChildProcess.make('git', [...args], { cwd, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' }),
    );

    const [stdout, stderr, code] = yield* Effect.all(
      [
        Stream.mkString(Stream.decodeText(child.stdout)),
        Stream.mkString(Stream.decodeText(child.stderr)),
        child.exitCode,
      ],
      { concurrency: 'unbounded' },
    );

    if (code !== 0) {
      return yield* Effect.fail(new Error(stderr.trim() || `git exited with code ${code}`));
    }

    return stdout.trim();
  }).pipe(Effect.scoped);

const writeText = (path: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.writeFileString(path, text);
  });

const mkdirp = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path, { recursive: true });
  });

const removeTree = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.remove(path, { recursive: true, force: true });
  });

const freshRoot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.makeTempDirectory({ prefix: 'mf-references-clone-' });
});

/** Reference metadata for the probe; `ref` is supplied per test. */
const reference = (ref?: string): Reference.Reference => {
  const fields = {
    name: 'effect',
    url: 'https://github.com/example/effect.git',
    purpose: 'Effect source.',
    added: '2026-07-22',
  };

  if (ref === undefined) return Reference.Reference.make(fields);

  return Reference.Reference.make({ ...fields, ref });
};

/** Create `<root>/.agents/@montflow/references/effect/source` as a git work tree with one commit. */
const makeClone = (root: string) =>
  Effect.gen(function* () {
    const paths = yield* Path.Path;
    const dir = Reference.clonePath(root, 'effect');
    yield* mkdirp(dir);
    yield* git(dir, ['init', '-b', 'main']);
    yield* git(dir, ['config', 'user.email', 'test@example.com']);
    yield* git(dir, ['config', 'user.name', 'Test']);
    yield* git(dir, ['remote', 'add', 'origin', 'https://github.com/example/effect.git']);
    yield* writeText(paths.join(dir, 'file.txt'), 'one\n');
    yield* git(dir, ['add', 'file.txt']);
    yield* git(dir, ['commit', '-m', 'first']);
    const first = yield* git(dir, ['rev-parse', 'HEAD']);

    return { dir, first };
  });

/** Commit another change and return its commit id. */
const secondCommit = (dir: string) =>
  Effect.gen(function* () {
    const paths = yield* Path.Path;
    yield* writeText(paths.join(dir, 'file.txt'), 'two\n');
    yield* git(dir, ['add', 'file.txt']);
    yield* git(dir, ['commit', '-m', 'second']);

    return yield* git(dir, ['rev-parse', 'HEAD']);
  });

Vitest.describe('CloneProbe', () => {
  Vitest.it.effect('reports a missing clone without touching the filesystem', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      const probe = yield* CloneProbe.CloneProbe;

      const observed = yield* probe.probe(root, reference());
      Vitest.expect(observed).toMatchObject({
        path: Reference.clonePath(root, 'effect'),
        state: 'missing',
        present: false,
        gitWorkTree: false,
        dirtyPaths: 0,
      });

      yield* removeTree(root);
    }).pipe(Effect.provide(Live)),
  );

  Vitest.it.effect('reports a clean clone at the recorded commit', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      const { first } = yield* makeClone(root);
      const probe = yield* CloneProbe.CloneProbe;

      const observed = yield* probe.probe(root, reference(first));
      Vitest.expect(observed).toMatchObject({
        state: 'present',
        present: true,
        isDirectory: true,
        gitWorkTree: true,
        dirtyPaths: 0,
        head: first,
        currentRef: 'main',
        origin: 'https://github.com/example/effect.git',
        matchesOrigin: true,
        refResolved: true,
        resolvedRefHead: first,
        matchesRef: true,
      });

      yield* removeTree(root);
    }).pipe(Effect.provide(Live)),
  );

  Vitest.it.effect('reports a dirty clone with its changed-path count', () =>
    Effect.gen(function* () {
      const paths = yield* Path.Path;
      const root = yield* freshRoot;
      const { dir, first } = yield* makeClone(root);
      yield* writeText(paths.join(dir, 'scratch.txt'), 'untracked\n');
      const probe = yield* CloneProbe.CloneProbe;

      const observed = yield* probe.probe(root, reference(first));
      Vitest.expect(observed.state).toBe('dirty');
      Vitest.expect(observed.dirtyPaths).toBe(1);
      Vitest.expect(observed.matchesRef).toBe(true);

      yield* removeTree(root);
    }).pipe(Effect.provide(Live)),
  );

  Vitest.it.effect('reports a ref mismatch when HEAD is not the recorded commit', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      const { dir, first } = yield* makeClone(root);
      const second = yield* secondCommit(dir);
      const probe = yield* CloneProbe.CloneProbe;

      const observed = yield* probe.probe(root, reference(first));
      Vitest.expect(observed).toMatchObject({
        state: 'ref-mismatch',
        head: second,
        refResolved: true,
        resolvedRefHead: first,
        matchesRef: false,
      });

      yield* removeTree(root);
    }).pipe(Effect.provide(Live)),
  );

  Vitest.it.effect('reports an unresolvable recorded ref', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      yield* makeClone(root);
      const probe = yield* CloneProbe.CloneProbe;

      const observed = yield* probe.probe(root, reference('missing-branch'));
      Vitest.expect(observed).toMatchObject({
        state: 'ref-mismatch',
        refResolved: false,
        matchesRef: false,
      });

      yield* removeTree(root);
    }).pipe(Effect.provide(Live)),
  );

  Vitest.it.effect('reports a directory that is not a git work tree', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      const dir = Reference.clonePath(root, 'effect');
      yield* mkdirp(dir);
      const probe = yield* CloneProbe.CloneProbe;

      const observed = yield* probe.probe(root, reference());
      Vitest.expect(observed).toMatchObject({
        state: 'present',
        present: true,
        isDirectory: true,
        gitWorkTree: false,
      });

      yield* removeTree(root);
    }).pipe(Effect.provide(Live)),
  );
});
