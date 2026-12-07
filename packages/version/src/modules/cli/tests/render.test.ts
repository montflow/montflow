import { NodeServices } from '@effect/platform-node';
import { Effect, Schema } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import * as Vitest from '@effect/vitest';
import * as BuildInfo from '../../build-info/index.js';
import * as Store from '../../store/index.js';
import * as Cli from '../index.js';

const fromJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

const toPrettyJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown, { space: 2 }));

/**
 * Rendering is the contract an agent parses: the human form must name every
 * field, the JSON form must stay one object with stable keys, and the store
 * line must be present only when the workspace actually has a store.
 *
 * Store fixtures are real files on disk, so `Store.read` exercises the same
 * paths the binary does.
 */

const identity: BuildInfo.Identity = {
  name: '@montflow/skills',
  version: '1.4.2',
  commit: 'a'.repeat(40),
  dirty: false,
  ref: 'main',
  checkout: '/checkout',
  source: 'package',
};

/** One throwaway workspace root. */
const withWorkspace = <A, E, R>(use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-version-cli-' });

    return yield* use(root);
  });

/** Read a workspace store with the platform layer the binary provides. */
const readStore = (root: string): Effect.Effect<Store.StoreState> =>
  Store.read(root).pipe(Effect.provide(NodeServices.layer));

/** Write a manifest into a workspace's skill store. */
const writeManifest = (root: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;
    const store = path.join(root, '.agents', 'skills');
    yield* fs.makeDirectory(store, { recursive: true });
    yield* fs.writeFileString(
      path.join(store, '.montflow-sync.json'),
      `${toPrettyJson({
        schemaVersion: 1,
        source: {
          path: '/checkout',
          remote: 'https://github.com/montflow/montflow',
          commit: 'b'.repeat(40),
          ref: 'main',
          version: '9.8.7',
        },
        syncedAt: '2026-10-28T00:00:00.000Z',
        skills: [{ name: 'alpha', version: '1.0.0', sha256: 'c'.repeat(64) }],
      })}\n`,
    );
  });

Vitest.layer(NodeServices.layer)('Cli.human runtime', (it) => {
  it.effect('prints every identity field when the workspace has no store', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const value = Cli.report(identity, yield* readStore(root));

        Vitest.expect(Cli.human(value)).toBe(
          [
            'name      @montflow/skills',
            'version   1.4.2',
            `commit    ${'a'.repeat(40)}`,
            'dirty     no',
            'ref       main',
            'checkout  /checkout',
          ].join('\n'),
        );
      }),
    ),
  );

  it.effect('reports a store without a manifest as unmanaged', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path;
        yield* fs.makeDirectory(path.join(root, '.agents', 'skills'), { recursive: true });

        const value = Cli.report(identity, yield* readStore(root));

        Vitest.expect(Cli.human(value).split('\n').at(-1)).toBe('store     unmanaged');
      }),
    ),
  );

  it.effect('reports the manifest source version and commit as the store', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        yield* writeManifest(root);

        const value = Cli.report(identity, yield* readStore(root));

        Vitest.expect(Cli.human(value).split('\n').at(-1)).toBe(
          `store     9.8.7 (${'b'.repeat(40)})`,
        );
      }),
    ),
  );

  it.effect('prints the dirty flag as yes when the tree is dirty', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const value = Cli.report({ ...identity, dirty: true }, yield* readStore(root));

        Vitest.expect(Cli.human(value)).toContain('dirty     yes');
      }),
    ),
  );
  it.effect('reports a corrupt manifest as corrupt, not unmanaged', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path;
        const store = path.join(root, '.agents', 'skills');
        yield* fs.makeDirectory(store, { recursive: true });
        yield* fs.writeFileString(path.join(store, '.montflow-sync.json'), '{ not json');

        const value = Cli.report(identity, yield* readStore(root));

        Vitest.expect(value.store).toStrictEqual({ status: 'corrupt' });
        Vitest.expect(Cli.human(value).split('\n').at(-1)).toBe('store     corrupt manifest');
      }),
    ),
  );

  it.effect('reports a newer manifest schema as unsupported', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path;
        const store = path.join(root, '.agents', 'skills');
        yield* fs.makeDirectory(store, { recursive: true });
        yield* fs.writeFileString(
          path.join(store, '.montflow-sync.json'),
          toJson({
            schemaVersion: 2,
            source: { path: '/checkout' },
            syncedAt: '2026-10-28T00:00:00.000Z',
            skills: [],
          }),
        );

        const value = Cli.report(identity, yield* readStore(root));

        Vitest.expect(value.store).toStrictEqual({ status: 'unsupported', schemaVersion: 2 });
      }),
    ),
  );
});

Vitest.it.effect('reports an unreadable manifest as unreadable, not unmanaged', () =>
  withWorkspace((root) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path;
      const store = path.join(root, '.agents', 'skills');
      yield* fs.makeDirectory(store, { recursive: true });
      const manifest = path.join(store, '.montflow-sync.json');
      // A directory where the manifest belongs fails with EISDIR for every
      // user, including root, so the fixture does not depend on chmod.
      yield* fs.makeDirectory(manifest, { recursive: true });

      const value = Cli.report(identity, yield* readStore(root));

      Vitest.expect(value.store).toStrictEqual({ status: 'unreadable' });
      Vitest.expect(Cli.human(value).split('\n').at(-1)).toBe('store     unreadable manifest');
    }),
  ).pipe(Effect.provide(NodeServices.layer)),
);

Vitest.it.effect('reports a shape-changed future manifest as unsupported', () =>
  withWorkspace((root) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path;
      const store = path.join(root, '.agents', 'skills');
      yield* fs.makeDirectory(store, { recursive: true });
      yield* fs.writeFileString(
        path.join(store, '.montflow-sync.json'),
        toJson({
          schemaVersion: 2,
          origin: { path: '/checkout' },
          syncedAt: '2026-10-28T00:00:00.000Z',
          entries: [],
        }),
      );

      const value = Cli.report(identity, yield* readStore(root));

      Vitest.expect(value.store).toStrictEqual({ status: 'unsupported', schemaVersion: 2 });
    }),
  ).pipe(Effect.provide(NodeServices.layer)),
);

Vitest.it.effect('reports an older schema as unsupported', () =>
  withWorkspace((root) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path;
      const store = path.join(root, '.agents', 'skills');
      yield* fs.makeDirectory(store, { recursive: true });
      yield* fs.writeFileString(
        path.join(store, '.montflow-sync.json'),
        toJson({ schemaVersion: 0 }),
      );

      const value = Cli.report(identity, yield* readStore(root));

      Vitest.expect(value.store).toStrictEqual({ status: 'unsupported', schemaVersion: 0 });
    }),
  ).pipe(Effect.provide(NodeServices.layer)),
);

Vitest.layer(NodeServices.layer)('Cli.json runtime', (it) => {
  it.effect('emits one JSON object with the identity and the store', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        yield* writeManifest(root);
        const value = Cli.report(identity, yield* readStore(root));

        const parsed: unknown = fromJson(Cli.json(value));

        Vitest.expect(parsed).toStrictEqual({
          name: '@montflow/skills',
          version: '1.4.2',
          commit: 'a'.repeat(40),
          dirty: false,
          ref: 'main',
          checkout: '/checkout',
          source: 'package',
          store: {
            status: 'managed',
            version: '9.8.7',
            commit: 'b'.repeat(40),
            syncedAt: '2026-10-28T00:00:00.000Z',
          },
        });
      }),
    ),
  );

  it.effect('omits git facts outside a checkout and the store when absent', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const value = Cli.report(
          {
            name: '@montflow/skills',
            version: '1.4.2',
            checkout: '/checkout',
            source: 'package',
          },
          yield* readStore(root),
        );

        const parsed: unknown = fromJson(Cli.json(value));

        Vitest.expect(parsed).toStrictEqual({
          name: '@montflow/skills',
          version: '1.4.2',
          checkout: '/checkout',
          source: 'package',
        });
      }),
    ),
  );
});

Vitest.layer(NodeServices.layer)('Cli.versionReport runtime', (it) => {
  it.effect('reports the version the package manifest declares', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path;
        const packageRoot = path.join(root, 'cli');
        yield* fs.makeDirectory(packageRoot, { recursive: true });
        yield* fs.writeFileString(
          path.join(packageRoot, 'package.json'),
          toJson({ name: '@montflow/skills', version: '9.9.9' }),
        );

        const value = yield* Cli.versionReport({ packageRoot, dir: root });

        Vitest.expect(value.name).toBe('@montflow/skills');
        Vitest.expect(value.version).toBe('9.9.9');
        Vitest.expect(value.source).toBe('package');
      }),
    ),
  );

  it.effect('fails with a tagged error when no identity is available', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const path = yield* Path;

        const error = yield* Cli.versionReport({
          packageRoot: path.join(root, 'missing'),
          dir: root,
        }).pipe(Effect.flip);

        Vitest.expect(error.message).toContain('cannot read a package.json');
      }),
    ),
  );
});

Vitest.layer(NodeServices.layer)('Store.read edge cases runtime', (it) => {
  it.effect('reports an unreadable store directory as unreadable', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path;
        // A file where `.agents` belongs makes the store path ENOTDIR, which is
        // not the same as a missing store.
        yield* fs.writeFileString(path.join(root, '.agents'), 'not a directory\n');

        const value = Cli.report(identity, yield* readStore(root));

        Vitest.expect(value.store).toStrictEqual({ status: 'unreadable' });
      }),
    ),
  );

  it.effect('rejects a non-finite schema version instead of emitting null', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path;
        const store = path.join(root, '.agents', 'skills');
        yield* fs.makeDirectory(store, { recursive: true });
        yield* fs.writeFileString(
          path.join(store, '.montflow-sync.json'),
          '{"schemaVersion":1e999,"source":{"path":"/x"},"syncedAt":"2026-10-28T00:00:00.000Z","skills":[]}',
        );

        const value = Cli.report(identity, yield* readStore(root));

        Vitest.expect(value.store).toStrictEqual({ status: 'corrupt' });
      }),
    ),
  );
});
