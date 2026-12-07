import { RuleTester } from 'oxlint/plugins-dev';

import { noBunGlobalRule } from '../no-bun-global.ts';

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

tester.run('montflow/no-bun-global', noBunGlobalRule, {
  valid: [
    'const Bun = { file: (path: string) => path }; Bun.file("a");',
    'function run(Bun: { spawn: (argv: string[]) => void }) { Bun.spawn([]); }',
    'const runtime = { file: 1 }; runtime.file;',
  ],
  invalid: [
    {
      code: 'const file = Bun.file(path);',
      errors: [{ messageId: 'bunGlobal', data: { member: 'file' } }],
    },
    {
      code: 'const child = Bun.spawn(argv);',
      errors: [{ messageId: 'bunGlobal', data: { member: 'spawn' } }],
    },
  ],
});
