import { RuleTester } from 'oxlint/plugins-dev';

import { preferBarrelImportsRule } from '../prefer-barrel-imports.ts';

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

const options = [
  { packages: [{ name: 'effect', barrels: ['effect', 'effect/testing', 'effect/*'] }] },
];

tester.run('montflow/prefer-barrel-imports', preferBarrelImportsRule, {
  valid: [
    { code: "import { Effect } from 'effect';", options },
    { code: "import { FileSystem } from 'effect/FileSystem';", options },
    { code: "import { x } from './local.ts';", options },
    { code: "import * as Local from './local.ts';", options },
  ],
  invalid: [
    {
      code: "import { Platform } from 'effect/unstable/platform/internal/platform';",
      options,
      errors: [
        {
          messageId: 'deepImport',
          data: {
            source: 'effect/unstable/platform/internal/platform',
            suggestion: 'effect/unstable',
          },
        },
      ],
    },
    {
      code: "import * as Effect from 'effect';",
      options,
      errors: [{ messageId: 'namespaceImport', data: { source: 'effect' } }],
    },
  ],
});
