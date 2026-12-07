import { RuleTester } from 'oxlint/plugins-dev';

import { noTryCatchRule } from '../no-try-catch.ts';

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

tester.run('montflow/no-try-catch', noTryCatchRule, {
  valid: [
    "import { Effect } from 'effect'; const program = Effect.try({ try: () => parse(text), catch: (cause) => cause });",
    'const value = Effect.runSync(program);',
  ],
  invalid: [
    {
      code: 'try { run(); } catch (error) { log(error); }',
      errors: [{ messageId: 'useTypedErrors' }],
    },
    {
      code: 'try { run(); } finally { cleanup(); }',
      errors: [{ messageId: 'useFinalizer' }],
    },
  ],
});
