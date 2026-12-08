import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Path } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { conform } from '@montflow/cli/testing';
import { makeCommand } from '../command.apps.module.js';

const SNAPSHOTS = new URL('./snapshots/', import.meta.url).pathname;

const GOOD = (name: string): string =>
  `---\nname: ${name}\ndescription: "Apply when ${name}. Do it."\n---\n\n# ${name}\n\nBody for ${name}.\n`;

const BROKEN = '---\nname: broken\ndescription: Fix it.\n---\n\n# B\n\nBody.\n';

const put = Effect.fnUntraced(function* (root: string, parts: ReadonlyArray<string>, text: string) {
  const fs = yield* FileSystem;
  const path = yield* Path.Path;
  const dir = path.join(root, ...parts);
  yield* fs.makeDirectory(dir, { recursive: true });
  yield* fs.writeFileString(path.join(dir, 'PRINCIPLE.md'), text);
});

/**
 * A rebuilt root at a fixed path, removed when the effect ends. The path is
 * part of the snapshot (`--dir`), so it cannot be random.
 */
const withRoot = (name: string, broken: boolean, use: (root: string) => Promise<void>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const root = `node_modules/.tmp/mf-principles-conformance/${name}`;
    yield* fs.remove(root, { recursive: true, force: true });
    yield* Effect.addFinalizer(() =>
      fs
        .remove(root, { recursive: true, force: true })
        .pipe(Effect.ignore({ log: 'Warn', message: 'conformance root cleanup failed' })),
    );
    const store = ['.agents', '@montflow', 'principles'];
    yield* put(root, [...store, 'alpha'], GOOD('alpha'));
    yield* put(root, [...store, 'beta'], GOOD('beta'));
    yield* put(root, [...store, 'extensions', 'gamma'], GOOD('gamma'));
    yield* put(
      root,
      [...store, 'extensions', 'alpha'],
      '---\nname: alpha\nextends: alpha\n---\n\n- Local rule.\n',
    );

    if (broken) yield* put(root, [...store, 'broken'], BROKEN);
    yield* Effect.promise(() => use(root));
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

Vitest.describe('mf principles conformance', () => {
  Vitest.it.effect('list conforms', () =>
    withRoot('list', false, (root) =>
      conform({
        command: makeCommand(),
        args: ['list', '--dir', root],
        snapshot: `${SNAPSHOTS}list.json`,
        program: 'mf principles',
      }),
    ),
  );

  Vitest.it.effect('filtered list conforms', () =>
    withRoot('list-filtered', false, (root) =>
      conform({
        command: makeCommand(),
        args: ['list', '--source', 'extension', '--name', 'a*', '--names-only', '--dir', root],
        snapshot: `${SNAPSHOTS}list-filtered.json`,
        program: 'mf principles',
      }),
    ),
  );

  Vitest.it.effect('verify conforms', () =>
    withRoot('verify', true, (root) =>
      conform({
        command: makeCommand(),
        args: ['verify', '--all', '--dir', root],
        snapshot: `${SNAPSHOTS}verify.json`,
        program: 'mf principles',
      }),
    ),
  );
});
