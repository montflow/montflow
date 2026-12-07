import { RuleTester } from 'oxlint/plugins-dev';

import { noNativeJsonRule } from '../no-native-json.ts';

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

tester.run('montflow/no-native-json', noNativeJsonRule, {
  valid: [
    "import { Schema } from 'effect'; const decode = Schema.decodeSync(Schema.fromJsonString(Schema.Json));",
    'const config = { JSON: 1 }; config.JSON;',
    "const payload = { JSON: 'x' }; const value = payload.JSON;",
    'function read(JSON: { parse: (s: string) => unknown }) { return JSON.parse("{}"); }',
  ],
  invalid: [
    {
      code: 'const value = JSON.parse(text);',
      errors: [{ messageId: 'useEffectJson' }],
    },
    {
      code: 'const text = JSON.stringify(value);',
      errors: [{ messageId: 'useEffectJson' }],
    },
    {
      code: 'const value = globalThis.JSON.parse(text);',
      errors: [{ messageId: 'useEffectJson' }],
    },
  ],
});
