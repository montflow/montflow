import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect } from 'effect';
import { ModelChain } from '../../model-chain/index.js';
import { FallbackStore } from '../index.js';

const current: FallbackStore.Config = {
  chain: ModelChain.parse(['a/one']),
  triggers: ['auth'],
};

/** A store snapshot at the shape `resolve` produces. */
const snapshot = (overrides: Partial<FallbackStore.Snapshot>) =>
  Effect.gen(function* () {
    return {
      path: yield* FallbackStore.file('/workspace'),
      present: true,
      source: 'store',
      config: FallbackStore.idle,
      issues: [],
      legacy: false,
      ...overrides,
    } satisfies FallbackStore.Snapshot;
  });

Vitest.layer(NodeServices.layer)('FallbackStore.adopt runtime', (it) => {
  it.effect('keeps the current chain when the snapshot has issues', () =>
    Effect.gen(function* () {
      const adopted = FallbackStore.adopt(
        current,
        yield* snapshot({
          config: { chain: ModelChain.parse(['b/two']), triggers: ['quota'] },
          issues: [
            {
              field: 'chain',
              message: 'chain must not be empty; delete the file to disable',
              fix: 'run mf-model-fallback set --chain <provider/model>,...',
            },
          ],
        }),
      );

      Vitest.expect(adopted).toStrictEqual(current);
    }),
  );

  it.effect('replaces the current chain with a valid snapshot', () =>
    Effect.gen(function* () {
      const config: FallbackStore.Config = {
        chain: ModelChain.parse(['b/two', 'c/three']),
        triggers: ['quota'],
      };

      const adopted = FallbackStore.adopt(current, yield* snapshot({ config }));

      Vitest.expect(adopted).toStrictEqual(config);
    }),
  );

  it.effect('replaces the current chain when a clean snapshot resolves idle', () =>
    Effect.gen(function* () {
      const adopted = FallbackStore.adopt(
        current,
        yield* snapshot({ present: false, source: 'none', config: FallbackStore.idle }),
      );

      Vitest.expect(adopted).toStrictEqual(FallbackStore.idle);
    }),
  );
});
