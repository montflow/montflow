import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { RuleTester } from 'oxlint/plugins-dev';

import { requireColocatedModuleTestsRule } from './require-colocated-module-tests.ts';

// The rule inspects the real filesystem to decide which directories are modules,
// so each case runs against a fixture tree created here.
const root = mkdtempSync(join(tmpdir(), 'require-colocated-'));

const moduleDirectory = join(root, 'feature');

mkdirSync(join(moduleDirectory, 'tests'), { recursive: true });

writeFileSync(join(moduleDirectory, 'index.ts'), "export * from './widget.ts';\n");

writeFileSync(join(moduleDirectory, 'widget.ts'), 'export const widget = 1;\n');

// A package root with a config file is not a module, so its tests/ folder is not a module tests folder.
const packageDirectory = join(root, 'package');

mkdirSync(join(packageDirectory, 'test'), { recursive: true });

writeFileSync(join(packageDirectory, 'package.json'), '{}\n');

writeFileSync(join(packageDirectory, 'vitest.config.ts'), 'export default {};\n');

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

tester.run('montflow/require-colocated-module-tests', requireColocatedModuleTestsRule, {
  valid: [
    {
      filename: join(moduleDirectory, 'tests', 'widget.test.ts'),
      code: "import { widget } from '../widget.ts';",
    },
    {
      filename: join(packageDirectory, 'test', 'plugin-loader.test.ts'),
      code: "import { load } from '../src/loader.ts';",
    },
    {
      filename: join(root, 'e2e', 'login.test.ts'),
      code: "import { login } from './login.ts';",
    },
  ],
  invalid: [
    {
      filename: join(moduleDirectory, 'widget.test.ts'),
      code: "import { widget } from './widget.ts';",
      errors: [{ messageId: 'misplaced' }],
    },
  ],
});
