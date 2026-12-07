import { RuleTester } from 'oxlint/plugins-dev';

import { noNativeDateRule } from '../no-native-date.ts';

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

tester.run('montflow/no-native-date', noNativeDateRule, {
  valid: [
    "import { DateTime } from 'effect'; const now = DateTime.nowUnsafe();",
    'const Date = { now: () => 0 }; Date.now();',
    'const record = { Date: 1 }; record.Date;',
  ],
  invalid: [
    {
      code: 'const now = new Date();',
      errors: [{ messageId: 'useDateTime' }],
    },
    {
      code: 'const ms = Date.now();',
      errors: [{ messageId: 'useDateTime' }],
    },
    {
      code: 'const Native = globalThis.Date;',
      errors: [{ messageId: 'useDateTime' }],
    },
  ],
});
