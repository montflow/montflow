import { RuleTester } from 'oxlint/plugins-dev';

import { noSilentIgnoreRule } from '../no-silent-ignore.ts';

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

tester.run('montflow/no-silent-ignore', noSilentIgnoreRule, {
  valid: [
    "import { Effect } from 'effect'; const program = effect.pipe(Effect.ignore({ log: 'Warn', message: 'cache miss' }));",
    "import { Effect } from 'effect'; const program = effect.pipe(Effect.ignoreCause({ log: 'Error' }));",
  ],
  invalid: [
    {
      code: "import { Effect } from 'effect'; const program = effect.pipe(Effect.ignore);",
      errors: [{ messageId: 'logIgnored', data: { method: 'ignore' } }],
    },
    {
      code: "import { Effect } from 'effect'; const program = Effect.ignore(effect);",
      errors: [{ messageId: 'logIgnored', data: { method: 'ignore' } }],
    },
    {
      code: "import { Effect } from 'effect'; const program = effect.pipe(Effect.ignoreCause({ log: false }));",
      errors: [{ messageId: 'logIgnored', data: { method: 'ignoreCause' } }],
    },
  ],
});
