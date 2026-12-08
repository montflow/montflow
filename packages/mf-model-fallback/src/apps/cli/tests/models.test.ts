import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem } from 'effect';
import { ModelCatalog } from '../../../modules/index.js';
import type { Deps } from '../index.js';
import { models } from '../index.js';

/** Run one case against a throwaway workspace; the directory is removed when the test's scope closes. */
const withTempDir = <A, E, R>(use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-fallback-' });

    return yield* use(root);
  });

const candidate = (
  providerID: string,
  modelID: string,
  outputCost: number,
): ModelCatalog.Candidate => ({
  label: `${providerID}/${modelID}`,
  providerID,
  modelID,
  name: modelID,
  context: 1000,
  outputCost,
  tools: true,
  status: 'active',
});

const catalog: ReadonlyArray<ModelCatalog.Candidate> = [
  candidate('a', 'one', 1),
  candidate('b', 'two', 2),
  candidate('c', 'three', 3),
  candidate('d', 'four', 4),
];

const deps = (candidates: ReadonlyArray<ModelCatalog.Candidate>): Deps => ({
  catalog: () => Effect.succeed(candidates),
  preferences: () => Effect.succeed({ favorite: [], recent: [], variant: new Map() }),
});

Vitest.layer(NodeServices.layer)('Engines.models runtime', (it) => {
  it.effect('returns only limit ranked models and the matching suggestion', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const result = yield* models({ cwd: root }, 2, deps(catalog));

        Vitest.expect(result.available.map((entry) => entry.label)).toStrictEqual([
          'a/one',
          'b/two',
        ]);
        Vitest.expect(result.suggested).toStrictEqual(['a/one', 'b/two']);
      }),
    ),
  );

  it.effect('keeps names matching the glob before the limit applies', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const result = yield* models({ cwd: root }, 1, deps(catalog), 't*');

        Vitest.expect(result.available.map((entry) => entry.label)).toStrictEqual(['b/two']);
      }),
    ),
  );

  it.effect('never suggests more than three models, even with a larger limit', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const result = yield* models({ cwd: root }, 10, deps(catalog));

        Vitest.expect(result.available.map((entry) => entry.label)).toStrictEqual([
          'a/one',
          'b/two',
          'c/three',
          'd/four',
        ]);
        Vitest.expect(result.suggested).toStrictEqual(['a/one', 'b/two', 'c/three']);
      }),
    ),
  );

  it.effect('surfaces the catalog failure as the engine error', () =>
    withTempDir((root) =>
      Effect.gen(function* () {
        const failing: Deps = {
          catalog: () => Effect.fail(new ModelCatalog.CatalogError({ reason: 'offline' })),
          preferences: () => Effect.succeed({ favorite: [], recent: [], variant: new Map() }),
        };

        const error = yield* models({ cwd: root }, 5, failing).pipe(Effect.flip);

        Vitest.expect(error).toBe('offline');
      }),
    ),
  );
});
