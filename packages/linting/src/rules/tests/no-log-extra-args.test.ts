import { RuleTester } from 'oxlint/plugins-dev';

import { noLogExtraArgsRule } from '../no-log-extra-args.ts';

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

tester.run('montflow/no-log-extra-args', noLogExtraArgsRule, {
  valid: [
    "import { Effect } from 'effect'; const program = Effect.log('started');",
    "import { Effect } from 'effect'; const program = Effect.logInfo('user saved').pipe(Effect.annotateLogs({ userId }));",
    "import { logWarning } from 'effect/Effect'; const program = logWarning('retrying');",
    "const logger = { logInfo: (...args: unknown[]) => args }; logger.logInfo('a', 'b');",
  ],
  invalid: [
    {
      code: "import { Effect } from 'effect'; const program = Effect.logInfo('user saved', userId);",
      errors: [{ messageId: 'extraArgs', data: { method: 'Effect.logInfo' } }],
    },
    {
      code: "import { Effect as E } from 'effect'; const program = E.logError('failed', cause, { retries: 2 });",
      errors: [{ messageId: 'extraArgs', data: { method: 'E.logError' } }],
    },
    {
      code: "import { logDebug } from 'effect/Effect'; const program = logDebug('cache', key);",
      errors: [{ messageId: 'extraArgs', data: { method: 'logDebug' } }],
    },
  ],
});
