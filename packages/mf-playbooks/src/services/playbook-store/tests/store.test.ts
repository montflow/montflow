import * as Fs from 'node:fs';
import * as Os from 'node:os';
import * as NodePath from 'node:path';
import { NodeFileSystem, NodePath as PlatformPath } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { PlaybookStore } from '../index.js';

const TestLive = Layer.provide(
  PlaybookStore.Default,
  Layer.mergeAll(NodeFileSystem.layer, PlatformPath.layer),
);

const SHIPPED = ['.agents', '@montflow', 'playbooks'];

const EXTENSIONS = ['.agents', '@montflow', 'playbooks', 'extensions'];

const freshRoot = (): string => Fs.mkdtempSync(NodePath.join(Os.tmpdir(), 'mf-playbooks-store-'));

const write = (root: string, store: ReadonlyArray<string>, name: string, text: string): void => {
  const dir = NodePath.join(root, ...store, name);
  Fs.mkdirSync(dir, { recursive: true });
  Fs.writeFileSync(NodePath.join(dir, 'PLAYBOOK.md'), text);
};

const GOOD = (name: string): string =>
  `---\nname: ${name}\ndescription: Run ${name}.\n---\n\n# T\n\nBody.\n`;

Vitest.describe('PlaybookStore', () => {
  Vitest.it.effect('a missing store reads as empty', () =>
    Effect.gen(function* () {
      const store = yield* PlaybookStore.PlaybookStore;
      const root = freshRoot();
      Vitest.expect(yield* store.readAllRaw(root)).toStrictEqual([]);
      Vitest.expect(yield* store.readExtensionsRaw(root)).toStrictEqual([]);
      Vitest.expect(yield* store.resolve(root)).toStrictEqual({ entries: [], issues: [] });
      Fs.rmSync(root, { recursive: true, force: true });
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect(
    'readAllRaw keeps undecodable and file-less directories while skipping reserved extensions dir',
    () =>
      Effect.gen(function* () {
        const store = yield* PlaybookStore.PlaybookStore;
        const root = freshRoot();
        write(root, SHIPPED, 'b-good', GOOD('b-good'));
        write(root, SHIPPED, 'a-broken', '# no frontmatter\n');
        write(root, EXTENSIONS, 'local-ext', GOOD('local-ext'));
        Fs.mkdirSync(NodePath.join(root, ...SHIPPED, 'c-empty'));
        Fs.writeFileSync(NodePath.join(root, ...SHIPPED, 'README.md'), 'x');
        const raws = yield* store.readAllRaw(root);
        Vitest.expect(raws.map((entry) => entry.name)).toStrictEqual([
          'a-broken',
          'b-good',
          'c-empty',
        ]);
        Vitest.expect(raws[2]?.raw).toBe('');
        Fs.rmSync(root, { recursive: true, force: true });
      }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect(
    'reads the extension store at .agents/@montflow/playbooks/extensions and resolves it over shipped',
    () =>
      Effect.gen(function* () {
        const store = yield* PlaybookStore.PlaybookStore;
        const root = freshRoot();
        write(root, SHIPPED, 'demo', GOOD('demo'));
        write(root, SHIPPED, 'kept', GOOD('kept'));
        write(root, EXTENSIONS, 'demo', 'mine\n');
        write(root, EXTENSIONS, 'extra', GOOD('extra'));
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
        Fs.rmSync(root, { recursive: true, force: true });
      }).pipe(Effect.provide(TestLive)),
  );
});

Vitest.describe('PlaybookStore.references', () => {
  Vitest.it.effect(
    'reads entry names from every store, skips reserved extensions dirs, and returns undefined principles when not installed',
    () =>
      Effect.gen(function* () {
        const store = yield* PlaybookStore.PlaybookStore;
        const root = freshRoot();
        write(root, SHIPPED, 'demo', GOOD('demo'));
        write(root, EXTENSIONS, 'local-flow', GOOD('local-flow'));

        const entry = (parts: ReadonlyArray<string>, file: string): void => {
          Fs.mkdirSync(NodePath.join(root, ...parts), { recursive: true });
          Fs.writeFileSync(NodePath.join(root, ...parts, file), 'x');
        };

        entry(['.agents', 'skills', 'mf-mode-why'], 'SKILL.md');
        entry(['.agents', 'skills', 'mf-mode-why', 'scripts', 'nested'], 'run.sh');
        entry(['.agents', 'skills', 'mf-mode-why', 'scripts', '.nested'], '.run.sh');
        entry(
          ['.agents', 'skills', 'mf-mode-why', 'scripts', 'node_modules', 'dependency'],
          'cli.js',
        );
        // Before principles store exists, references.principles is undefined.
        const beforePrinciples = yield* store.references(root);
        Vitest.expect(beforePrinciples.principles).toBeUndefined();

        // Once principles (shipped or extension) exist, references.principles is populated.
        entry(['.agents', '@montflow', 'principles', 'fix-root-causes'], 'PRINCIPLE.md');
        entry(['.agents', '@montflow', 'principles', 'extensions', 'local-rule'], 'PRINCIPLE.md');
        // A directory without its entry file does not count.
        Fs.mkdirSync(NodePath.join(root, '.agents', 'skills', 'empty'), { recursive: true });
        const references = yield* store.references(root);
        Vitest.expect(references.root).toBe(root);
        Vitest.expect([...(references.skills ?? [])]).toStrictEqual(['mf-mode-why']);
        Vitest.expect([...(references.principles ?? [])].toSorted()).toStrictEqual([
          'fix-root-causes',
          'local-rule',
        ]);
        Vitest.expect([...(references.playbooks ?? [])].toSorted()).toStrictEqual([
          'demo',
          'local-flow',
        ]);
        Vitest.expect(references.scripts).toStrictEqual(
          new Set([
            '.agents/skills/mf-mode-why/scripts/nested/run.sh',
            '.agents/skills/mf-mode-why/scripts/.nested/.run.sh',
          ]),
        );
        const bare = yield* store.references(NodePath.join(root, 'missing'));
        Vitest.expect(bare.skills?.size).toBe(0);
        Vitest.expect(bare.principles).toBeUndefined();
        Vitest.expect(bare.scripts.size).toBe(0);
        Fs.rmSync(root, { recursive: true, force: true });
      }).pipe(Effect.provide(TestLive)),
  );
});
