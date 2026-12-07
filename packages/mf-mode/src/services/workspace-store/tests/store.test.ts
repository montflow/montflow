import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Layer, Path, Schema } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { WorkspaceStore } from '../index.js';

const fromJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const StoreLayer = WorkspaceStore.Default.pipe(Layer.provideMerge(NodeServices.layer));

Vitest.describe('WorkspaceStore', () => {
  Vitest.it.effect('resolves global path via env override, XDG_CONFIG_HOME, or HOME', () =>
    Effect.gen(function* () {
      const store = yield* WorkspaceStore.WorkspaceStore;
      Vitest.expect(
        store.globalFileOf({
          MF_MODE_WORKSPACE_CONFIG: '/custom/ws.json',
          XDG_CONFIG_HOME: '/xdg',
          HOME: '/home/dev',
        }),
      ).toBe('/custom/ws.json');
      Vitest.expect(store.globalFileOf({ XDG_CONFIG_HOME: '/xdg', HOME: '/home/dev' })).toBe(
        '/xdg/montflow/workspace.json',
      );
      Vitest.expect(store.globalFileOf({ HOME: '/home/dev' })).toBe(
        '/home/dev/.config/montflow/workspace.json',
      );
      Vitest.expect(store.globalFileOf({})).toBeUndefined();
    }).pipe(Effect.provide(StoreLayer)),
  );

  Vitest.it.effect('writes git-tracked repo config without git-ignoring it and reads it back', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-mode-ws-store-' });

      const store = yield* WorkspaceStore.WorkspaceStore;
      const before = yield* store.readFile(store.repoFileOf(root));
      Vitest.expect(before.exists).toBe(false);

      yield* store.writeRepo(root, { version: 1, extends: ['herdr-app', 'github'] });
      Vitest.expect(yield* fs.exists(path.join(root, '.agents/@montflow/mode/.gitignore'))).toBe(
        false,
      );

      const after = yield* store.readFile(store.repoFileOf(root));
      Vitest.expect(after.exists).toBe(true);

      if (after.exists) {
        Vitest.expect(fromJson(after.raw)).toEqual({
          version: 1,
          extends: ['herdr-app', 'github'],
        });
      }
    }).pipe(Effect.provide(StoreLayer)),
  );
});
