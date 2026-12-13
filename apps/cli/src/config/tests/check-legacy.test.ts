import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import { CONFIG_FILE, UPGRADE_GUIDE, checkLegacy } from '../index.js';

const TestLive = NodeServices.layer;

/** A temp repo holding an empty JSON object at each repo-relative path. */
const repoWith = (files: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-legacy-' });

    for (const file of files) {
      yield* fs.makeDirectory(path.dirname(path.join(root, file)), { recursive: true });
      yield* fs.writeFileString(path.join(root, file), '{}\n');
    }

    return root;
  });

Vitest.describe('checkLegacy', () => {
  Vitest.it.effect('names every 0.x config file found and the "Upgrading to 1.0" guide', () =>
    Effect.gen(function* () {
      const root = yield* repoWith([
        '.agents/@montflow/mode/workspace.json',
        '.agents/@montflow/worktree.json',
      ]);

      const error = yield* checkLegacy(root).pipe(Effect.flip);

      Vitest.expect(error.message).toContain('.agents/@montflow/mode/workspace.json');
      Vitest.expect(error.message).toContain('.agents/@montflow/worktree.json');
      Vitest.expect(error.message).toContain('Upgrading to 1.0');
      Vitest.expect(error.message).toContain(UPGRADE_GUIDE);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('passes a repo that only has config.json', () =>
    Effect.gen(function* () {
      yield* checkLegacy(yield* repoWith([CONFIG_FILE]));
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );
});
