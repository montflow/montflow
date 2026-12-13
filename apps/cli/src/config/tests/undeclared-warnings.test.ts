import * as Vitest from '@effect/vitest';
import { type Lock, STANDALONE_OWNER, undeclaredWarnings } from '../index.js';

const HASH = `sha256-${'0'.repeat(64)}`;

const LOCK: Lock = {
  montflow: '1.0.0',
  artifacts: {
    '.agents/skills/mf-mode': { kind: 'skill', package: '@montflow/mode', hash: HASH },
    '.agents/skills/mf-mode-tdd': { kind: 'skill', package: '@montflow/mode', hash: HASH },
    '.agents/skills/caveman-compression': { kind: 'skill', package: STANDALONE_OWNER, hash: HASH },
  },
};

Vitest.describe('undeclaredWarnings', () => {
  Vitest.it(
    'names the key and the install command for a declared domain that is not installed',
    () => {
      Vitest.expect(undeclaredWarnings({ prompts: {} }, undefined, new Set())).toEqual([
        'warning: config.json declares "prompts" but @montflow/prompts is not installed. Run: mf packages install prompts',
      ]);
    },
  );

  Vitest.it('says nothing when every declared and locked package is installed', () => {
    const installed = new Set(['@montflow/prompts', '@montflow/mode']);

    Vitest.expect(undeclaredWarnings({ prompts: {}, mode: {} }, LOCK, installed)).toEqual([]);
  });

  Vitest.it('warns once per uninstalled lock owner and never for standalone skills', () => {
    Vitest.expect(undeclaredWarnings({}, LOCK, new Set())).toEqual([
      'warning: lock.json lists artifacts of @montflow/mode but it is not installed. Run: mf packages install mode',
    ]);
  });

  Vitest.it('does not repeat a package the config already warned about', () => {
    Vitest.expect(undeclaredWarnings({ mode: {} }, LOCK, new Set())).toEqual([
      'warning: config.json declares "mode" but @montflow/mode is not installed. Run: mf packages install mode',
    ]);
  });
});
