import * as Fs from 'node:fs';
import * as Os from 'node:os';
import * as NodePath from 'node:path';
import { NodeFileSystem, NodePath as PlatformPath } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Layer } from 'effect';
import { PrincipleStore } from '../index.js';

const TestLive = Layer.provide(
  PrincipleStore.Default,
  Layer.mergeAll(NodeFileSystem.layer, PlatformPath.layer),
);

const SHIPPED = ['.agents', '@montflow', 'principles'];
const EXTENSIONS = ['.agents', '@montflow', 'principles', 'extensions'];

const freshRoot = (): string => Fs.mkdtempSync(NodePath.join(Os.tmpdir(), 'mf-principles-store-'));

const write = (root: string, store: ReadonlyArray<string>, name: string, text: string): void => {
  const dir = NodePath.join(root, ...store, name);
  Fs.mkdirSync(dir, { recursive: true });
  Fs.writeFileSync(NodePath.join(dir, 'PRINCIPLE.md'), text);
};

const GOOD = (name: string): string =>
  `---\nname: ${name}\ndescription: Apply when ${name}.\n---\n\n# T\n\nBody.\n`;

Vitest.describe('PrincipleStore', () => {
  Vitest.it.effect('a missing store reads as empty', () =>
    Effect.gen(function* () {
      const store = yield* PrincipleStore.PrincipleStore;
      const root = freshRoot();
      try {
        Vitest.expect(yield* store.readAllRaw(root)).toStrictEqual([]);
        Vitest.expect(yield* store.readExtensionsRaw(root)).toStrictEqual([]);
        Vitest.expect(yield* store.resolve(root)).toStrictEqual({ entries: [], issues: [] });
      } finally {
        Fs.rmSync(root, { recursive: true, force: true });
      }
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect(
    'readAllRaw keeps undecodable and file-less directories, and skips extensions/',
    () =>
      Effect.gen(function* () {
        const store = yield* PrincipleStore.PrincipleStore;
        const root = freshRoot();
        try {
          write(root, SHIPPED, 'b-good', GOOD('b-good'));
          write(root, SHIPPED, 'a-broken', '# no frontmatter\n');
          Fs.mkdirSync(NodePath.join(root, ...SHIPPED, 'c-empty'));
          Fs.writeFileSync(NodePath.join(root, ...SHIPPED, 'README.md'), 'x');
          // Nested extensions directory must never be returned by readAllRaw.
          write(root, EXTENSIONS, 'local-only', GOOD('local-only'));

          const raws = yield* store.readAllRaw(root);
          Vitest.expect(raws.map((entry) => entry.name)).toStrictEqual([
            'a-broken',
            'b-good',
            'c-empty',
          ]);
          Vitest.expect(raws[2]?.raw).toBe('');
        } finally {
          Fs.rmSync(root, { recursive: true, force: true });
        }
      }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect(
    'reads .agents/@montflow/principles/extensions and resolves it over the shipped store',
    () =>
      Effect.gen(function* () {
        const store = yield* PrincipleStore.PrincipleStore;
        const root = freshRoot();
        try {
          write(root, SHIPPED, 'demo', GOOD('demo'));
          write(root, SHIPPED, 'kept', GOOD('kept'));
          write(root, EXTENSIONS, 'demo', 'mine\n');
          write(root, EXTENSIONS, 'extra', GOOD('extra'));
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
        } finally {
          Fs.rmSync(root, { recursive: true, force: true });
        }
      }).pipe(Effect.provide(TestLive)),
  );
});
