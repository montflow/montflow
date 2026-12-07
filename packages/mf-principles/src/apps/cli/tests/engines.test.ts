import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Layer, Path } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Engines, Renderers } from '../index.js';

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

const HUMAN: Renderers.RenderOptions = { human: true, verbose: false };

const VERBOSE: Renderers.RenderOptions = { human: false, verbose: true };

Vitest.describe('engines and renderers', () => {
  Vitest.it.effect('list renders one index line per principle', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        yield* write(root, 'beta', GOOD('beta'));
        yield* write(root, 'alpha', GOOD('alpha'));
        const rows = yield* Engines.list(root);
        Vitest.expect(Renderers.list(rows)).toBe(
          'alpha: Apply when alpha. Do it.\nbeta: Apply when beta. Do it.',
        );
        Vitest.expect(Renderers.list(rows, VERBOSE)).toContain(
          'path=.agents/@montflow/principles/alpha/PRINCIPLE.md',
        );
        Vitest.expect(Renderers.list(rows, HUMAN)).toMatch(/^NAME {2,}DESCRIPTION {2,}SOURCE\n/);
        Vitest.expect(Renderers.list([])).toBe('No principles.');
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
          Vitest.expect(Renderers.show(single)).toBe('# alpha\n\nBody for alpha.\n');

          const batch = yield* Engines.show(root, ' beta , alpha , beta ');
          Vitest.expect(batch.map((entry) => entry.name)).toStrictEqual(['beta', 'alpha']);
          Vitest.expect(Renderers.show(batch)).toBe(
            [
              '<!-- principle: beta (source=shipped) -->',
              '# beta',
              '',
              'Body for beta.',
              '',
              '---',
              '',
              '<!-- principle: alpha (source=shipped) -->',
              '# alpha',
              '',
              'Body for alpha.',
              '',
            ].join('\n'),
          );

          const singleMissing = yield* Engines.show(root, 'nope').pipe(Effect.flip);
          Vitest.expect(singleMissing).toBe(
            "Unknown principle 'nope'. Run `mf-principles list` to see the store.",
          );

          const multiMissing = yield* Engines.show(root, 'alpha, ghost1, ghost2').pipe(Effect.flip);
          Vitest.expect(multiMissing).toBe(
            "Unknown principles: 'ghost1', 'ghost2'. Run `mf-principles list` to see the store.",
          );

          const emptyInput = yield* Engines.show(root, ' , ').pipe(Effect.flip);
          Vitest.expect(emptyInput).toBe(
            'No principle names provided. Run `mf-principles list` to see the store.',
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
        Vitest.expect(Renderers.verify(all)).toBe(
          "error broken [description] Must open with its trigger ('Apply when …', 'Apply before …').\nsummary entries=2 issues=1 warnings=0",
        );
        Vitest.expect(Renderers.verify(all, { human: true, verbose: true })).toBe(
          "✓ alpha\n✗ broken [description] Must open with its trigger ('Apply when …', 'Apply before …').\nentries 2 · errors 1 · warnings 0",
        );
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
          Vitest.expect(Renderers.list(rows)).toBe(
            [
              'alpha: Apply when alpha. Do it. source=extension extends=alpha',
              'beta: Apply when ours. Do it. source=extension replaces=beta',
              'mine: Apply when mine. Do it. source=extension',
            ].join('\n'),
          );
          Vitest.expect(Renderers.list(rows, VERBOSE)).toContain(
            'path=.agents/@montflow/principles/extensions/mine/PRINCIPLE.md',
          );

          const extended = yield* Engines.show(root, 'alpha');
          Vitest.expect(Renderers.show(extended)).toBe(
            '# alpha\n\nBody for alpha.\n\n## Local additions\n\n- Our rule.\n',
          );

          const added = yield* Engines.show(root, 'mine');
          Vitest.expect(Renderers.show(added)).toBe('# mine\n\nBody for mine.\n');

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
          Vitest.expect(Renderers.verify(broken)).toBe(
            [
              "error extension/beta [name] Must match the directory name 'beta'.",
              "error extension/beta [description] Must open with its trigger ('Apply when …', 'Apply before …').",
              'summary entries=2 issues=2 warnings=0',
            ].join('\n'),
          );
        }).pipe(Effect.provide(TestLive)),
      ),
  );
});
