import { RuleTester } from 'oxlint/plugins-dev';

import { requireModuleIndexRule } from '../require-module-index.ts';

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

tester.run('montflow/require-module-index', requireModuleIndexRule, {
  valid: [
    { filename: 'src/app/main.ts', code: "import { Widget } from './widget/index.ts';" },
    { filename: 'src/app/widget/index.ts', code: "export * from './widget.module.ts';" },
    {
      filename: 'src/app/widget/widget.module.ts',
      code: "import { helper } from './helper.module.ts';",
    },
    { filename: 'src/app/main.ts', code: "import { helper } from './helper.ts';" },
  ],
  invalid: [
    {
      filename: 'src/app/main.ts',
      code: "import { Widget } from './widget/widget.module.ts';",
      errors: [
        {
          messageId: 'moduleImplementation',
          data: { moduleName: 'Widget', suggestion: './widget/index.ts' },
        },
      ],
    },
    {
      filename: 'src/app/main.ts',
      code: "export * from './widget/widget.module.ts';",
      errors: [{ messageId: 'moduleImplementation' }],
    },
  ],
});
