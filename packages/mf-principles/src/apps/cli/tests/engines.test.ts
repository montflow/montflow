import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Layer, Path } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Engines } from '../index.js';

const TestLive = Layer.provide(Engines.Live, NodeServices.layer);

/** Runs `use` against a fresh temp root that is removed when the effect ends. */
const withRoot = <A, E, R>(use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-principles-cli-' });

    return yield* use(root);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const put = Effect.fnUntraced(function* (root: string, parts: ReadonlyArray<string>, text: string) {
  const fs = yield* FileSystem;
  const path = yield* Path.Path;
  const dir = path.join(root, ...parts);
  yield* fs.makeDirectory(dir, { recursive: true });
  yield* fs.writeFileString(path.join(dir, 'PRINCIPLE.md'), text);
});

const write = (root: string, name: string, text: string) =>
  put(root, ['.agents', '@montflow', 'principles', name], text);

const extend = (root: string, name: string, text: string) =>
  put(root, ['.agents', '@montflow', 'principles', 'extensions', name], text);

const GOOD = (name: string): string =>
  `---\nname: ${name}\ndescription: Apply when ${name}. Do it.\n---\n\n# ${name}\n\nBody for ${name}.\n`;

Vitest.describe('engines', () => {
  Vitest.it.effect('list returns one row per principle, name-sorted', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        yield* write(root, 'beta', GOOD('beta'));
        yield* write(root, 'alpha', GOOD('alpha'));
        const rows = yield* Engines.list(root);
        Vitest.expect(
          rows.map((row) => [row.name, row.description, row.source.kind]),
        ).toStrictEqual([
          ['alpha', 'Apply when alpha. Do it.', 'shipped'],
          ['beta', 'Apply when beta. Do it.', 'shipped'],
        ]);
      }).pipe(Effect.provide(TestLive)),
    ),
  );

  Vitest.it.effect('list filters by source and by a whole-name glob before returning rows', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        yield* write(root, 'alpha', GOOD('alpha'));
        yield* write(root, 'beta', GOOD('beta'));
        yield* extend(root, 'gamma', GOOD('gamma'));

        const names = (options: Engines.ListOptions) =>
          Engines.list(root, options).pipe(Effect.map((rows) => rows.map((row) => row.name)));

        Vitest.expect(yield* names({ source: 'extension' })).toStrictEqual(['gamma']);
        Vitest.expect(yield* names({ source: 'shipped' })).toStrictEqual(['alpha', 'beta']);
        Vitest.expect(yield* names({ name: '*a' })).toStrictEqual(['alpha', 'beta', 'gamma']);
        Vitest.expect(yield* names({ name: '?eta' })).toStrictEqual(['beta']);
        Vitest.expect(yield* names({ name: 'alp*' })).toStrictEqual(['alpha']);
        Vitest.expect(yield* names({ name: 'nope' })).toStrictEqual([]);
        Vitest.expect(yield* names({ source: 'extension', name: 'alpha' })).toStrictEqual([]);
      }).pipe(Effect.provide(TestLive)),
    ),
  );

  Vitest.it.effect(
    'show prints body-only for single and divided bodies for multiple, trims & deduplicates, and fails on unknown slugs',
    () =>
      withRoot((root) =>
        Effect.gen(function* () {
          yield* write(root, 'alpha', GOOD('alpha'));
          yield* write(root, 'beta', GOOD('beta'));

          const single = yield* Engines.show(root, 'alpha');
          Vitest.expect(single.map((entry) => entry.body)).toStrictEqual([
            '# alpha\n\nBody for alpha.',
          ]);

          const batch = yield* Engines.show(root, ' beta , alpha , beta ');
          Vitest.expect(batch.map((entry) => entry.name)).toStrictEqual(['beta', 'alpha']);

          const singleMissing = yield* Engines.show(root, 'nope').pipe(Effect.flip);
          Vitest.expect(singleMissing).toBe(
            "Unknown principle 'nope'. Run `mf principles list` to see the store.",
          );

          const multiMissing = yield* Engines.show(root, 'alpha, ghost1, ghost2').pipe(Effect.flip);
          Vitest.expect(multiMissing).toBe(
            "Unknown principles: 'ghost1', 'ghost2'. Run `mf principles list` to see the store.",
          );

          const emptyInput = yield* Engines.show(root, ' , ').pipe(Effect.flip);
          Vitest.expect(emptyInput).toBe(
            'No principle names provided. Run `mf principles list` to see the store.',
          );
        }).pipe(Effect.provide(TestLive)),
      ),
  );

  Vitest.it.effect('verify covers the store, one name, or refuses both', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        yield* write(root, 'alpha', GOOD('alpha'));
        yield* write(
          root,
          'broken',
          '---\nname: broken\ndescription: Fix it.\n---\n\n# B\n\nBody.\n',
        );
        const all = yield* Engines.verify(root);
        Vitest.expect(all.entries.map((entry) => entry.name)).toStrictEqual(['alpha', 'broken']);
        Vitest.expect(all.issueCount).toBe(1);
        Vitest.expect(all.entries[1]?.result.issues).toStrictEqual([
          {
            field: 'description',
            message: "Must open with its trigger ('Apply when …', 'Apply before …').",
          },
        ]);
        const one = yield* Engines.verify(root, { name: 'alpha' });
        Vitest.expect(one.issueCount).toBe(0);
        const missing = yield* Engines.verify(root, { name: 'nope' });
        Vitest.expect(missing.issueCount).toBe(1);
        const both = yield* Engines.verify(root, { name: 'alpha', all: true }).pipe(Effect.flip);
        Vitest.expect(both).toContain('not both');
      }).pipe(Effect.provide(TestLive)),
    ),
  );

  Vitest.it.effect(
    'extensions in .agents/@montflow/principles/extensions extend, replace, and add without polluting shipped verify',
    () =>
      withRoot((root) =>
        Effect.gen(function* () {
          yield* write(root, 'alpha', GOOD('alpha'));
          yield* write(root, 'beta', GOOD('beta'));
          yield* extend(root, 'alpha', '---\nname: alpha\nextends: alpha\n---\n\n- Our rule.\n');
          yield* extend(root, 'beta', GOOD('beta').replace('Apply when beta.', 'Apply when ours.'));
          yield* extend(root, 'mine', GOOD('mine'));

          const rows = yield* Engines.list(root);
          Vitest.expect(rows.map((row) => [row.name, row.source])).toStrictEqual([
            ['alpha', { kind: 'extension', mode: 'extends', target: 'alpha' }],
            ['beta', { kind: 'extension', mode: 'replaces' }],
            ['mine', { kind: 'extension', mode: 'adds' }],
          ]);

          const extended = yield* Engines.show(root, 'alpha');
          Vitest.expect(extended[0]?.body).toBe(
            '# alpha\n\nBody for alpha.\n\n## Local additions\n\n- Our rule.',
          );

          const added = yield* Engines.show(root, 'mine');
          Vitest.expect(added[0]?.body).toBe('# mine\n\nBody for mine.');

          const clean = yield* Engines.verify(root);
          Vitest.expect(clean.issueCount).toBe(0);
          Vitest.expect(clean.entries.map((entry) => entry.name)).toStrictEqual([
            'alpha',
            'beta',
            'extension/alpha',
            'extension/beta',
            'extension/mine',
          ]);

          yield* extend(
            root,
            'beta',
            '---\nname: wrong\ndescription: Fix it.\n---\n\n# B\n\nBody.\n',
          );
          const broken = yield* Engines.verify(root, { name: 'beta' });
          Vitest.expect(broken.issueCount).toBe(2);
          Vitest.expect(
            broken.entries.flatMap((entry) => entry.result.issues.map((i) => i.field)),
          ).toStrictEqual(['name', 'description']);
        }).pipe(Effect.provide(TestLive)),
      ),
  );
});
