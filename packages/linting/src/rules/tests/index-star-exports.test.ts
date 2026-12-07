import { RuleTester } from 'oxlint/plugins-dev';

import { indexStarExportsRule } from '../index-star-exports.ts';

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

tester.run('montflow/index-star-exports', indexStarExportsRule, {
  valid: [
    { filename: 'src/feature/index.ts', code: "export * from './a.ts';" },
    { filename: 'src/feature/index.ts', code: "export * as Alpha from './a.ts';" },
    { filename: 'src/feature/a.ts', code: 'export const value = 1;' },
  ],
  invalid: [
    {
      filename: 'src/feature/index.ts',
      code: "export { value } from './a.ts';",
      errors: [{ messageId: 'named' }],
    },
    {
      filename: 'src/feature/index.ts',
      code: 'export const value = 1;',
      errors: [{ messageId: 'other' }],
    },
    {
      filename: 'src/feature/index.ts',
      code: "import { value } from './a.ts';",
      errors: [{ messageId: 'other' }],
    },
  ],
});
