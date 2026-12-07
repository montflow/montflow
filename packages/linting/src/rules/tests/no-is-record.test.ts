import { RuleTester } from 'oxlint/plugins-dev';

import { noIsRecordRule } from '../no-is-record.ts';

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

tester.run('montflow/no-is-record', noIsRecordRule, {
  valid: [
    "import { Schema } from 'effect'; const ok = Schema.is(Schema.Record(Schema.String, Schema.Unknown))(value);",
    'const object = { isRecord: (value: unknown) => value !== null };',
  ],
  invalid: [
    {
      code: 'if (isRecord(value)) { use(value); }',
      errors: [{ messageId: 'useSchema' }],
    },
  ],
});
