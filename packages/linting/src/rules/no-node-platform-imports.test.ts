import { RuleTester } from 'oxlint/plugins-dev';

import { noNodePlatformImportsRule } from './no-node-platform-imports.ts';

const tester = new RuleTester({ languageOptions: { parserOptions: { lang: 'ts' } } });

tester.run('montflow/no-node-platform-imports', noNodePlatformImportsRule, {
  valid: [
    {
      filename: 'src/runtime.ts',
      code: 'import { FileSystem } from "effect/FileSystem";',
    },
    {
      filename: 'src/runtime.ts',
      code: 'import { NodeFileSystem } from "@effect/platform-node";',
    },
    {
      filename: 'src/runtime.ts',
      code: 'import { join } from "./local-path.ts";',
    },
    {
      filename: 'src/store.test.ts',
      code: 'import * as Fs from "node:fs";',
    },
    {
      filename: 'src/services/store/tests/helpers.ts',
      code: 'import * as Os from "node:os";',
    },
    {
      filename: 'src/runtime.ts',
      code: 'const Bun = { file: (path: string) => path }; Bun.file("a");',
    },
  ],
  invalid: [
    {
      filename: 'src/runtime.ts',
      code: 'import * as Fs from "node:fs";',
      errors: [
        {
          messageId: 'platformImport',
          data: {
            module: 'node:fs',
            suggestion: 'the `FileSystem` service from "effect/FileSystem"',
          },
        },
      ],
    },
    {
      filename: 'src/runtime.ts',
      code: 'import { join } from "node:path";',
      errors: [
        {
          messageId: 'platformImport',
          data: { module: 'node:path', suggestion: 'the `Path` service from "effect/Path"' },
        },
      ],
    },
    {
      filename: 'src/runtime.ts',
      code: 'import { execFile } from "node:child_process";',
      errors: [
        {
          messageId: 'platformImport',
          data: {
            module: 'node:child_process',
            suggestion:
              'the `ChildProcessSpawner` service from "effect/process/ChildProcessSpawner"',
          },
        },
      ],
    },
    {
      filename: 'src/runtime.ts',
      code: 'export { tmpdir } from "node:os";',
      errors: [{ messageId: 'platformImport' }],
    },
    {
      filename: 'src/runtime.ts',
      code: 'const Fs = await import("node:fs/promises");',
      errors: [{ messageId: 'platformImport' }],
    },
    {
      filename: 'src/runtime.ts',
      code: 'import { randomUUID } from "node:crypto";',
      errors: [{ messageId: 'platformImport' }],
    },
    {
      filename: 'src/runtime.ts',
      code: 'import { Worker } from "node:worker_threads";',
      errors: [{ messageId: 'platformImport' }],
    },
    {
      filename: 'src/runtime.ts',
      code: 'import test from "node:test";',
      errors: [{ messageId: 'platformImport' }],
    },
    {
      filename: 'src/runtime.ts',
      code: 'import { Database } from "bun:sqlite";',
      errors: [
        {
          messageId: 'platformImport',
          data: {
            module: 'bun:sqlite',
            suggestion: 'the `SqlClient` service from "effect/sql" with a driver layer',
          },
        },
      ],
    },
    {
      filename: 'src/runtime.ts',
      code: 'import { $ } from "bun";',
      errors: [{ messageId: 'platformImport' }],
    },
    {
      filename: 'src/runtime.ts',
      code: 'const file = Bun.file(path);',
      errors: [{ messageId: 'bunGlobal', data: { member: 'file' } }],
    },
    {
      filename: 'src/runtime.ts',
      code: 'const child = Bun.spawn(argv);',
      errors: [{ messageId: 'bunGlobal', data: { member: 'spawn' } }],
    },
  ],
});
