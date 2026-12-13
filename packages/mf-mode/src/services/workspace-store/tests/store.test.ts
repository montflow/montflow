import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { CONFIG_FILE } from '@montflow/cli';
import { Effect, Layer, Path } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { WorkspaceStore } from '../index.js';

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

  Vitest.it.effect('reads the repo config from the mode.workspace key of config.json', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-mode-ws-store-' });
      const store = yield* WorkspaceStore.WorkspaceStore;

      Vitest.expect(store.repoFileOf(root)).toBe(path.join(root, CONFIG_FILE));
      Vitest.expect(yield* store.readRepo(root)).toBeUndefined();

      yield* fs.makeDirectory(path.dirname(store.repoFileOf(root)), { recursive: true });
      yield* fs.writeFileString(
        store.repoFileOf(root),
        '{ "mode": { "workspace": { "extends": ["herdr-app", "github"] } } }',
      );

      Vitest.expect(yield* store.readRepo(root)).toEqual({ extends: ['herdr-app', 'github'] });
    }).pipe(Effect.scoped, Effect.provide(StoreLayer)),
  );
});
