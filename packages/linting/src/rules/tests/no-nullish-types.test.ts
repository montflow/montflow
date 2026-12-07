import { RuleTester } from 'oxlint/plugins-dev';

import { noNullishTypesRule } from '../no-nullish-types.ts';

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

tester.run('montflow/no-nullish-types', noNullishTypesRule, {
  valid: [
    "import { Option } from 'effect'; type User = { readonly nickname: Option.Option<string> };",
    'type Name = string;',
    'type Count = number | bigint;',
  ],
  invalid: [
    {
      code: 'type Name = string | null;',
      errors: [{ messageId: 'nullish', data: { type: 'null' } }],
    },
    {
      code: 'type Name = string | undefined;',
      errors: [{ messageId: 'nullish', data: { type: 'undefined' } }],
    },
    {
      code: 'interface User { nickname?: string; }',
      errors: [{ messageId: 'optional' }],
    },
    {
      code: 'function greet(name?: string) { return name; }',
      errors: [{ messageId: 'optional' }],
    },
  ],
});
