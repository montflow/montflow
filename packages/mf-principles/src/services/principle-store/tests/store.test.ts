import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Layer, Path } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { PrincipleStore } from '../index.js';

const TestLive = Layer.provide(PrincipleStore.Default, NodeServices.layer);

const SHIPPED = ['.agents', '@montflow', 'principles'];

const EXTENSIONS = ['.agents', '@montflow', 'principles', 'extensions'];

/** Runs `use` against a fresh temp root that is removed when the effect ends. */
const withRoot = <A, E, R>(use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-principles-store-' });

    return yield* use(root);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const write = Effect.fnUntraced(function* (
  root: string,
  store: ReadonlyArray<string>,
  name: string,
  text: string,
) {
  const fs = yield* FileSystem;
  const path = yield* Path.Path;
  const dir = path.join(root, ...store, name);
  yield* fs.makeDirectory(dir, { recursive: true });
  yield* fs.writeFileString(path.join(dir, 'PRINCIPLE.md'), text);
});

const GOOD = (name: string): string =>
  `---\nname: ${name}\ndescription: Apply when ${name}.\n---\n\n# T\n\nBody.\n`;

Vitest.describe('PrincipleStore', () => {
  Vitest.it.effect('a missing store reads as empty', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        const store = yield* PrincipleStore.PrincipleStore;
        Vitest.expect(yield* store.readAllRaw(root)).toStrictEqual([]);
        Vitest.expect(yield* store.readExtensionsRaw(root)).toStrictEqual([]);
        Vitest.expect(yield* store.resolve(root)).toStrictEqual({ entries: [], issues: [] });
      }).pipe(Effect.provide(TestLive)),
    ),
  );

  Vitest.it.effect(
    'readAllRaw keeps undecodable and file-less directories, and skips extensions/',
    () =>
      withRoot((root) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem;
          const path = yield* Path.Path;
          const store = yield* PrincipleStore.PrincipleStore;
          yield* write(root, SHIPPED, 'b-good', GOOD('b-good'));
          yield* write(root, SHIPPED, 'a-broken', '# no frontmatter\n');
          yield* fs.makeDirectory(path.join(root, ...SHIPPED, 'c-empty'));
          yield* fs.writeFileString(path.join(root, ...SHIPPED, 'README.md'), 'x');
          // Nested extensions directory must never be returned by readAllRaw.
          yield* write(root, EXTENSIONS, 'local-only', GOOD('local-only'));

          const raws = yield* store.readAllRaw(root);
          Vitest.expect(raws.map((entry) => entry.name)).toStrictEqual([
            'a-broken',
            'b-good',
            'c-empty',
          ]);
          Vitest.expect(raws[2]?.raw).toBe('');
        }).pipe(Effect.provide(TestLive)),
      ),
  );

  Vitest.it.effect(
    'reads .agents/@montflow/principles/extensions and resolves it over the shipped store',
    () =>
      withRoot((root) =>
        Effect.gen(function* () {
          const store = yield* PrincipleStore.PrincipleStore;
          yield* write(root, SHIPPED, 'demo', GOOD('demo'));
          yield* write(root, SHIPPED, 'kept', GOOD('kept'));
          yield* write(root, EXTENSIONS, 'demo', 'mine\n');
          yield* write(root, EXTENSIONS, 'extra', GOOD('extra'));
          const shipped = yield* store.readAllRaw(root);
          Vitest.expect(shipped.map((entry) => entry.name)).toStrictEqual(['demo', 'kept']);

          const extensions = yield* store.readExtensionsRaw(root);
          Vitest.expect(extensions).toStrictEqual([
            { name: 'demo', raw: 'mine\n' },
            { name: 'extra', raw: GOOD('extra') },
          ]);

          const { entries } = yield* store.resolve(root);
          Vitest.expect(entries).toStrictEqual([
            { name: 'demo', source: { kind: 'extension', mode: 'replaces' }, text: 'mine\n' },
            { name: 'extra', source: { kind: 'extension', mode: 'adds' }, text: GOOD('extra') },
            { name: 'kept', source: { kind: 'shipped' }, text: GOOD('kept') },
          ]);
        }).pipe(Effect.provide(TestLive)),
      ),
  );
});
