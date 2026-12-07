import { NodeServices } from '@effect/platform-node';
import { Effect, FileSystem, Layer, Path } from 'effect';
import * as Vitest from '@effect/vitest';
import { Reference, ReferenceStore, Verifier } from '../../../index.js';

const Live = ReferenceStore.Default.pipe(Layer.provideMerge(NodeServices.layer));

const writeText = (path: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.writeFileString(path, text);
  });

const readText = (path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.readFileString(path, 'utf8');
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

/** A directory symlink at `path` pointing to `target`. */
const linkDir = (target: string, path: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.symlink(target, path);
  });

/** A throwaway workspace root. */
const freshRoot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.makeTempDirectory({ prefix: 'mf-references-store-' });
});

/** The canonical valid entry used across the store tests. */
const ENTRY = Reference.Reference.make({
  name: 'effect',
  url: 'https://github.com/Effect-TS/effect-smol',
  purpose: 'Effect v4 source, published upstream as effect-smol.',
  added: '2026-07-22',
});

const BODY = '\n# Notes\n\nPinned for the runtime work.\n';

Vitest.describe('ReferenceStore', () => {
  Vitest.it.effect('writes, scans, reads, and removes one entry', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      const store = yield* ReferenceStore.ReferenceStore;

      yield* store.write(root, ENTRY, BODY);

      Vitest.expect(yield* store.exists(root, 'effect')).toBe(true);
      Vitest.expect(yield* store.list(root)).toStrictEqual(['effect']);
      Vitest.expect(yield* store.readRaw(root, 'effect')).toBe(
        Reference.encodeReferenceFile({ reference: ENTRY, body: BODY }),
      );
      Vitest.expect(yield* store.readOne(root, 'effect')).toEqual(ENTRY);

      const snapshot = yield* store.scan(root);
      Vitest.expect(snapshot.present).toBe(true);
      Vitest.expect(snapshot.entries).toHaveLength(1);
      Vitest.expect(snapshot.entries[0]?.extraFiles).toStrictEqual([]);
      Vitest.expect(Verifier.verifyStore(snapshot).valid).toBe(true);

      yield* store.remove(root, 'effect');
      Vitest.expect(yield* store.exists(root, 'effect')).toBe(false);
      const missing = yield* store.readRaw(root, 'effect').pipe(Effect.flip);
      Vitest.expect(missing.reason).toBe("No reference 'effect'.");

      yield* removeTree(root);
    }).pipe(Effect.provide(Live)),
  );

  Vitest.it.effect('reads a missing root as empty, not as a failure', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      const store = yield* ReferenceStore.ReferenceStore;

      Vitest.expect(yield* store.list(root)).toStrictEqual([]);
      const snapshot = yield* store.scan(root);
      Vitest.expect(snapshot).toStrictEqual({ present: false, entries: [] });
      Vitest.expect(Verifier.verifyStore(snapshot).valid).toBe(false);

      yield* removeTree(root);
    }).pipe(Effect.provide(Live)),
  );

  Vitest.it.effect('preserves body notes across write and read', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      const store = yield* ReferenceStore.ReferenceStore;
      const body = '\n# Notes\n\nTag `v2.0.18` upstream.\n\n## History\n\nFirst registered here.\n';

      yield* store.write(root, ENTRY, body);
      const raw = yield* store.readRaw(root, 'effect');
      Vitest.expect(raw).toContain(body);

      yield* removeTree(root);
    }).pipe(Effect.provide(Live)),
  );

  Vitest.it.effect('reports an invalid entry instead of decoding it', () =>
    Effect.gen(function* () {
      const paths = yield* Path.Path;
      const root = yield* freshRoot;
      const store = yield* ReferenceStore.ReferenceStore;
      const dir = paths.join(root, Reference.STORE_DIR, 'effect');
      yield* mkdirp(dir);
      yield* writeText(paths.join(dir, Reference.ENTRY_FILE), '---\nname: Effect\n---\n');

      const failure = yield* store.readOne(root, 'effect').pipe(Effect.flip);
      Vitest.expect(failure.reason).toContain('not a valid REFERENCE.md');

      yield* removeTree(root);
    }).pipe(Effect.provide(Live)),
  );

  Vitest.it.effect('surfaces unexpected files beside REFERENCE.md', () =>
    Effect.gen(function* () {
      const paths = yield* Path.Path;
      const root = yield* freshRoot;
      const store = yield* ReferenceStore.ReferenceStore;
      yield* store.write(root, ENTRY, BODY);
      const dir = paths.join(root, Reference.STORE_DIR, 'effect');
      yield* writeText(paths.join(dir, 'NOTES.md'), 'stray\n');

      const snapshot = yield* store.scan(root);
      Vitest.expect(snapshot.entries[0]?.extraFiles).toStrictEqual(['NOTES.md']);
      const verified = Verifier.verifyStore(snapshot);
      Vitest.expect(verified.valid).toBe(true);
      Vitest.expect(verified.entries[0]?.issues[0]?.severity).toBe('warning');

      yield* removeTree(root);
    }).pipe(Effect.provide(Live)),
  );
});

Vitest.describe('ReferenceStore path safety', () => {
  Vitest.it.effect('rejects traversal, nested, and absolute names in every entry operation', () =>
    Effect.gen(function* () {
      const paths = yield* Path.Path;
      const root = yield* freshRoot;
      const store = yield* ReferenceStore.ReferenceStore;
      const outside = paths.join(root, 'secret');
      yield* mkdirp(outside);
      yield* writeText(paths.join(outside, Reference.ENTRY_FILE), 'name: secret\n');

      for (const name of ['../secret', 'nested/name', outside, '.', '..']) {
        const read = yield* store.readRaw(root, name).pipe(Effect.flip);
        Vitest.expect(read.reason).toBe(`Invalid reference name '${name}'.`);
        const removed = yield* store.remove(root, name).pipe(Effect.flip);
        Vitest.expect(removed.reason).toBe(`Invalid reference name '${name}'.`);
        const exists = yield* store.exists(root, name).pipe(Effect.flip);
        Vitest.expect(exists.reason).toBe(`Invalid reference name '${name}'.`);
      }

      Vitest.expect(yield* readText(paths.join(outside, Reference.ENTRY_FILE))).toBe(
        'name: secret\n',
      );

      yield* removeTree(root);
    }).pipe(Effect.provide(Live)),
  );

  Vitest.it.effect(
    'skips a symlinked entry directory in scan and refuses to read or remove it',
    () =>
      Effect.gen(function* () {
        const paths = yield* Path.Path;
        const root = yield* freshRoot;
        const store = yield* ReferenceStore.ReferenceStore;
        const outside = paths.join(root, 'outside');
        const storeDir = paths.join(root, Reference.STORE_DIR);
        yield* mkdirp(outside);
        yield* mkdirp(storeDir);
        yield* writeText(
          paths.join(outside, Reference.ENTRY_FILE),
          Reference.encodeReferenceFile({
            reference: Reference.Reference.make({
              name: 'linked',
              url: 'https://example.test/owner/linked.git',
              purpose: 'Out-of-store fixture.',
              added: '2026-10-26',
            }),
            body: '\n# Notes\n',
          }),
        );
        yield* linkDir(outside, paths.join(storeDir, 'linked'));

        const snapshot = yield* store.scan(root);
        Vitest.expect(snapshot.entries).toStrictEqual([]);
        Vitest.expect(yield* store.list(root)).toStrictEqual([]);

        const read = yield* store.readRaw(root, 'linked').pipe(Effect.flip);
        Vitest.expect(read.reason).toContain('is a symlink');
        const exists = yield* store.exists(root, 'linked').pipe(Effect.flip);
        Vitest.expect(exists.reason).toContain('is a symlink');
        const removed = yield* store.remove(root, 'linked').pipe(Effect.flip);
        Vitest.expect(removed.reason).toContain('is a symlink');
        Vitest.expect(yield* readText(paths.join(outside, Reference.ENTRY_FILE))).toContain(
          'name: linked',
        );

        yield* removeTree(root);
      }).pipe(Effect.provide(Live)),
  );
});
