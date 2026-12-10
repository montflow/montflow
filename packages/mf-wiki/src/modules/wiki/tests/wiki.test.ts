import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import * as Wiki from '../index.js';

/** Writes each `relative path -> text` under a fresh temp root, then runs `use` on it. */
const withRepo = <A, E, R>(
  files: Record<string, string>,
  use: (root: string) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-wiki-' });

    for (const [rel, text] of Object.entries(files)) {
      const absolute = path.join(root, rel);
      yield* fs.makeDirectory(path.dirname(absolute), { recursive: true });
      yield* fs.writeFileString(absolute, text);
    }

    return yield* use(root);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const CLEAN_INDEX = '# Home\n\n- [A](./a.md)\n- [B](./b.md)\n';

Vitest.describe('Wiki.verify', () => {
  Vitest.it.effect('passes a clean root wiki with no findings', () =>
    withRepo(
      {
        'wiki/index.md': CLEAN_INDEX,
        'wiki/a.md': 'Value.\n\n[home](./index.md)\n',
        'wiki/b.md': 'Value.\n',
      },
      (root) =>
        Effect.gen(function* () {
          Vitest.expect(yield* Wiki.verify(root)).toStrictEqual([]);
        }),
    ),
  );

  Vitest.it.effect('reports a wiki directory with no index.md against the index path', () =>
    withRepo({ 'wiki/a.md': 'Value.\n' }, (root) =>
      Effect.gen(function* () {
        Vitest.expect(yield* Wiki.verify(root)).toStrictEqual([
          { file: 'wiki/index.md', check: 'index', message: 'wiki has no index.md' },
        ]);
      }),
    ),
  );

  Vitest.it.effect('discovers packages/*/wiki and names the affected file', () =>
    withRepo(
      {
        'packages/mf-x/wiki/index.md': '# Home\n\n- [A](./a.md)\n',
        'packages/mf-x/wiki/a.md': '[gone](./nope.md)\n',
        'packages/mf-plain/README.md': 'no wiki here\n',
      },
      (root) =>
        Effect.gen(function* () {
          const findings = yield* Wiki.verify(root);

          Vitest.expect(findings).toHaveLength(1);
          Vitest.expect(findings[0]).toMatchObject({
            file: 'packages/mf-x/wiki/a.md',
            check: 'relative-links',
          });
        }),
    ),
  );

  Vitest.it.effect('runs the index-links and forbidden-sections checks per page', () =>
    withRepo(
      {
        'wiki/index.md': '# Home\n\n- [A](./a.md)\n',
        'wiki/a.md': 'Value.\n\n## Roadmap\n',
        'wiki/b.md': 'Value.\n',
      },
      (root) =>
        Effect.gen(function* () {
          const checks = (yield* Wiki.verify(root)).map((finding) => finding.check).toSorted();

          Vitest.expect(checks).toStrictEqual(['forbidden-sections', 'index-links']);
        }),
    ),
  );

  Vitest.it.effect('returns no findings when there is no wiki at all', () =>
    withRepo({ 'README.md': 'root\n' }, (root) =>
      Effect.gen(function* () {
        Vitest.expect(yield* Wiki.verify(root)).toStrictEqual([]);
      }),
    ),
  );
});

Vitest.describe('Wiki.discover', () => {
  Vitest.it.effect('lists root wiki first, then each package wiki in name order', () =>
    withRepo(
      {
        'wiki/index.md': '',
        'packages/mf-b/wiki/index.md': '',
        'packages/mf-a/wiki/index.md': '',
      },
      (root) =>
        Effect.gen(function* () {
          Vitest.expect(yield* Wiki.discover(root)).toStrictEqual([
            'wiki',
            'packages/mf-a/wiki',
            'packages/mf-b/wiki',
          ]);
        }),
    ),
  );
});
