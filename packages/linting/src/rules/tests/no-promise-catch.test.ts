import { RuleTester } from 'oxlint/plugins-dev';

import { noPromiseCatchRule } from '../no-promise-catch.ts';

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

tester.run('montflow/no-promise-catch', noPromiseCatchRule, {
  valid: [
    {
      code: "import { Effect } from 'effect'; Effect.tryPromise({ try: () => fetchUser(id), catch: toError }).pipe(Effect.catchTag('FetchError', handle));",
    },
    {
      code: 'promise.catch(handle);',
      filename: 'e2e/login.spec.ts',
    },
  ],
  invalid: [
    {
      code: 'promise.catch(handle);',
      errors: [{ messageId: 'usePromiseCatch' }],
    },
    {
      code: 'fetchUser(id).then(onUser, onError);',
      errors: [{ messageId: 'useThenRejection' }],
    },
  ],
});
