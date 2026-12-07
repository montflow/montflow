import { NodeServices } from '@effect/platform-node';
import { Effect, FileSystem, Layer, Path, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import { CloneProbe, Git, Reference, ReferenceStore } from '../../../index.js';

/** Run git in `cwd`, failing on a non-zero exit. The child is scoped to the call. */
export const git = (cwd: string, args: ReadonlyArray<string>) =>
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

export const writeText = (path: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.writeFileString(path, text);
  });

export const mkdirp = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(path, { recursive: true });
  });

export const removeTree = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.remove(path, { recursive: true, force: true });
  });

export const readText = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.readFileString(path, 'utf8');
  });

export const freshRoot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.makeTempDirectory({ prefix: 'mf-references-cli-' });
});

/** One upstream repository with a first commit and two tag spellings. */
export interface Origin {
  readonly dir: string;
  readonly first: string;
}

export const makeOrigin = Effect.gen(function* () {
  const dir = yield* freshRoot;
  yield* git(dir, ['init', '-b', 'main']);
  yield* git(dir, ['config', 'user.email', 'test@example.com']);
  yield* git(dir, ['config', 'user.name', 'Test']);
  const paths = yield* Path.Path;
  yield* writeText(paths.join(dir, 'file.txt'), 'one\n');
  yield* git(dir, ['add', 'file.txt']);
  yield* git(dir, ['commit', '-m', 'first']);
  const first = yield* git(dir, ['rev-parse', 'HEAD']);
  yield* git(dir, ['tag', 'v1']);
  yield* git(dir, ['tag', '-a', 'v2', '-m', 'release']);

  return { dir, first } satisfies Origin;
});

/** A workspace root that is a git work tree, as `add` requires. */
export const makeWorkspace = Effect.gen(function* () {
  const root = yield* freshRoot;
  const paths = yield* Path.Path;
  yield* git(root, ['init', '-b', 'main']);
  yield* git(root, ['config', 'user.email', 'test@example.com']);
  yield* git(root, ['config', 'user.name', 'Test']);
  yield* writeText(paths.join(root, 'workspace.txt'), 'workspace\n');
  yield* git(root, ['add', 'workspace.txt']);
  yield* git(root, ['commit', '-m', 'workspace']);

  return root;
});

/** Add one commit to an origin and return its id. */
let advanceCounter = 0;

export const advanceOrigin = (dir: string) =>
  Effect.gen(function* () {
    const paths = yield* Path.Path;
    advanceCounter += 1;
    yield* writeText(paths.join(dir, 'file.txt'), `${advanceCounter}\n`);
    yield* git(dir, ['add', 'file.txt']);
    yield* git(dir, ['commit', '-m', 'advance']);

    return yield* git(dir, ['rev-parse', 'HEAD']);
  });

/** Clone `origin` into the derived path, then give it the entry's https origin. */
export const makeClone = (
  root: string,
  slug: string,
  origin: string,
  url: string,
  rewrite = true,
) =>
  Effect.gen(function* () {
    const paths = yield* Path.Path;
    const dir = Reference.clonePath(root, slug);
    yield* mkdirp(paths.join(root, Reference.STORE_DIR, slug));
    yield* git(root, ['clone', '--quiet', origin, dir]);
    yield* git(dir, ['config', 'user.email', 'test@example.com']);
    yield* git(dir, ['config', 'user.name', 'Test']);
    yield* git(dir, ['remote', 'set-url', 'origin', url]);

    if (rewrite) yield* git(dir, ['config', `url.${origin}.insteadOf`, url]);

    return dir;
  });

export const URL = 'https://example.test/montflow/fixture.git';

export const PURPOSE = 'Fixture repo for the CLI engine.';

/** One entry's fields, with defaults that pass verification. */
export interface EntryFields {
  readonly name: string;
  readonly url?: string;
  readonly purpose?: string;
  readonly added?: string;
  readonly ref?: string;
}

export const entry = (fields: EntryFields): Reference.Reference => {
  const base = {
    name: fields.name,
    url: fields.url ?? URL,
    purpose: fields.purpose ?? PURPOSE,
    added: fields.added ?? '2026-10-26',
  };

  if (fields.ref === undefined) return Reference.Reference.make(base);

  return Reference.Reference.make({ ...base, ref: fields.ref });
};

/** Write one valid `REFERENCE.md` without going through the store service. */
export const seedEntry = (root: string, fields: EntryFields) =>
  Effect.gen(function* () {
    const paths = yield* Path.Path;
    const reference = entry(fields);
    const dir = paths.join(root, Reference.STORE_DIR, reference.name);
    yield* mkdirp(dir);
    yield* writeText(
      paths.join(dir, Reference.ENTRY_FILE),
      Reference.encodeReferenceFile({ reference, body: '\n# Notes\n' }),
    );

    return reference;
  });

/** Create the store directory without an entry. */
export const seedStoreRoot = (root: string) =>
  Effect.gen(function* () {
    const paths = yield* Path.Path;
    yield* mkdirp(paths.join(root, Reference.STORE_DIR));
  });

export const readOrEmpty = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.readFileString(path, 'utf8');
  }).pipe(Effect.orElseSucceed(() => ''));

export const pathExists = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.exists(path);
  });

export interface CallLog {
  readonly clone: Array<string>;
  readonly fetch: Array<string>;
}

export const counters = (): CallLog => ({ clone: [], fetch: [] });

/** The platform services every fixture layer is built on. */
const nodeLive = NodeServices.layer;

/** `git` for port methods, which must carry no requirements. */
const portGit = (cwd: string, args: ReadonlyArray<string>) =>
  git(cwd, args).pipe(Effect.provide(nodeLive));

/** Read the configured origin URL, without git's `insteadOf` rewriting. */
const rawOrigin = (path: string) =>
  portGit(path, ['config', '--get', 'remote.origin.url']).pipe(
    Effect.map((value) => (value === '' ? undefined : value)),
    Effect.orElseSucceed(() => undefined),
  );

const rawOriginPort = Layer.unwrap(
  Effect.gen(function* () {
    const base = yield* Git.GitPort;
    const impl: Git.GitPortImpl = { ...base, origin: rawOrigin };

    return Layer.succeed(Git.GitPort, impl);
  }),
).pipe(Layer.provide(Git.Default), Layer.provide(nodeLive));

/** A recording port that maps every https clone onto one local fixture. */
export const recordingPort = (origin: string, calls: CallLog) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const base = yield* Git.GitPort;

      const impl: Git.GitPortImpl = {
        ...base,
        origin: rawOrigin,
        clone: (url, destination) =>
          Effect.gen(function* () {
            calls.clone.push(url);
            const result = yield* base.clone(origin, destination);

            if (result.ok) {
              yield* portGit(destination, ['remote', 'set-url', 'origin', url]).pipe(Effect.orDie);
              yield* portGit(destination, ['config', `url.${origin}.insteadOf`, url]).pipe(
                Effect.orDie,
              );
            }

            return result;
          }),
        fetch: (path) => {
          calls.fetch.push(path);

          return base.fetch(path);
        },
      };

      return Layer.succeed(Git.GitPort, impl);
    }),
  ).pipe(Layer.provide(Git.Default), Layer.provide(nodeLive));

const composeLive = (
  port: Layer.Layer<Git.GitPort>,
  storeLayer: Layer.Layer<ReferenceStore.ReferenceStore, never, FileSystem.FileSystem | Path.Path>,
) => {
  const store = storeLayer.pipe(Layer.provide(nodeLive));
  const probe = CloneProbe.Default.pipe(Layer.provide(Layer.mergeAll(port, nodeLive)));
  const providers = Layer.mergeAll(port, nodeLive, store, probe);

  return Layer.mergeAll(providers, Git.GitLifecycleDefault.pipe(Layer.provide(providers)));
};

/** Real filesystem and git, with the raw-origin test override. */
export const realLive = composeLive(rawOriginPort, ReferenceStore.Default);

/** Real filesystem, with every https clone mapped onto a local fixture. */
export const cloningLive = (origin: string, calls: CallLog) =>
  composeLive(recordingPort(origin, calls), ReferenceStore.Default);
