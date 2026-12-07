import * as Fs from 'node:fs';
import * as Os from 'node:os';
import * as NodePath from 'node:path';
import * as Vitest from '@effect/vitest';
import { Effect, Layer, Schema } from 'effect';
import { NodeFileSystem, NodePath as EffectNodePath } from '@effect/platform-node';
import { WorkspaceStore } from '../index.js';

const fromJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

const StoreLayer = WorkspaceStore.Default.pipe(
  Layer.provide(Layer.mergeAll(NodeFileSystem.layer, EffectNodePath.layer)),
);

const freshRoot = (): string => Fs.mkdtempSync(NodePath.join(Os.tmpdir(), 'mf-mode-ws-store-'));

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
      const root = freshRoot();

      Vitest.onTestFinished(() => {
        Fs.rmSync(root, { recursive: true, force: true });
      });

      const store = yield* WorkspaceStore.WorkspaceStore;
      const before = yield* store.readFile(store.repoFileOf(root));
      Vitest.expect(before.exists).toBe(false);

      yield* store.writeRepo(root, { version: 1, extends: ['herdr-app', 'github'] });
      Vitest.expect(Fs.existsSync(NodePath.join(root, '.agents/@montflow/mode/.gitignore'))).toBe(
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
