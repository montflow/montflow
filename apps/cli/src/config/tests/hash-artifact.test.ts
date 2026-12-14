import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import { hashArtifact, hashFileBytes, hashTreeBytes } from '../index.js';

const TestLive = NodeServices.layer;

const TARGET = '.agents/skills/demo';

/** A temp repo with `files` written under `TARGET`, in the order given. */
const repoWithTree = (files: ReadonlyArray<readonly [string, string]>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-hash-' });

    for (const [name, text] of files) {
      const file = path.join(root, TARGET, name);
      yield* fs.makeDirectory(path.dirname(file), { recursive: true });
      yield* fs.writeFileString(file, text);
    }

    return root;
  });

const treeHash = (files: ReadonlyArray<readonly [string, string]>) =>
  repoWithTree(files).pipe(Effect.flatMap((root) => hashArtifact(root, TARGET, 'tree')));

const SKILL: ReadonlyArray<readonly [string, string]> = [
  ['SKILL.md', '# demo\n'],
  ['scripts/run.ts', 'export {};\n'],
  ['references/a.md', 'a\n'],
];

Vitest.describe('hashArtifact', () => {
  Vitest.it.effect('hashes a file as the sha256 of its bytes', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-hash-' });
      yield* fs.writeFileString(path.join(root, 'prompt.json'), 'abc');

      Vitest.expect(yield* hashArtifact(root, 'prompt.json', 'file')).toBe(
        'sha256-ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      );
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect(
    'gives the same tree hash in another repo whatever order files were written',
    () =>
      Effect.gen(function* () {
        const first = yield* treeHash(SKILL);
        const reversed = yield* treeHash(SKILL.toReversed());

        Vitest.expect(first).toMatch(/^sha256-[0-9a-f]{64}$/);
        Vitest.expect(reversed).toBe(first);
      }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('changes when a file is edited, renamed, or added', () =>
    Effect.gen(function* () {
      const base = yield* treeHash(SKILL);
      const edited = yield* treeHash([['SKILL.md', '# demo!\n'], ...SKILL.slice(1)]);
      const renamed = yield* treeHash([['README.md', '# demo\n'], ...SKILL.slice(1)]);
      const added = yield* treeHash([...SKILL, ['notes.md', '']]);

      Vitest.expect(new Set([base, edited, renamed, added]).size).toBe(4);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('ignores files the OS drops into a folder, at any depth', () =>
    Effect.gen(function* () {
      const base = yield* treeHash(SKILL);

      const littered = yield* treeHash([
        ...SKILL,
        ['.DS_Store', 'finder'],
        ['references/Thumbs.db', 'explorer'],
        ['scripts/desktop.ini', 'explorer'],
      ]);

      Vitest.expect(littered).toBe(base);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('gives the hash of the same files read from disk or held in memory', () =>
    Effect.gen(function* () {
      const encoder = new TextEncoder();
      const files: ReadonlyArray<readonly [string, string]> = [...SKILL, ['.DS_Store', 'finder']];
      const onDisk = yield* treeHash(files);

      const inMemory = yield* hashTreeBytes(
        Object.fromEntries(files.map(([name, text]) => [name, encoder.encode(text)])),
      );

      Vitest.expect(inMemory).toBe(onDisk);
      Vitest.expect(yield* hashFileBytes(encoder.encode('abc'))).toBe(
        'sha256-ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      );
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );
});
