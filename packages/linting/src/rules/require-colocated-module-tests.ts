import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep } from 'node:path';

import { defineRule } from '@oxlint/plugins';

function hasModuleEntry(directory: string) {
  if (basename(directory) === 'tests') return false;

  if (!existsSync(directory)) return false;

  const files = readdirSync(directory);

  if (files.some((file) => file.endsWith('.module.ts'))) return true;

  if (
    files.some((file) => file.endsWith('.ts') && file !== 'index.ts' && !file.endsWith('.test.ts'))
  ) {
    return true;
  }

  if (!files.includes('index.ts')) return false;

  if (files.includes('tests')) return true;

  const indexSource = readFileSync(resolve(directory, 'index.ts'), 'utf8');

  return /^(?:import|const|let|var|function|class|interface|type)\b/m.test(indexSource);
}

function findModuleDirectory(directory: string) {
  let candidate = resolve(directory);

  while (true) {
    // A package root holds configs and entry points, never a module of its own.
    if (existsSync(resolve(candidate, 'package.json'))) return undefined;

    if (hasModuleEntry(candidate)) return candidate;

    const parent = dirname(candidate);

    if (parent === candidate) return undefined;

    candidate = parent;
  }
}

function isEndToEndPath(filename: string) {
  const segments = filename.split(sep);

  return segments.includes('e2e') || filename.includes(`${sep}tooling${sep}oxlint${sep}`);
}

export const requireColocatedModuleTestsRule = defineRule({
  meta: {
    type: 'suggestion',
    docs: {
      description: "Require module unit tests to live in the module's `tests/` directory.",
    },
    messages: {
      misplaced:
        'Module unit tests must live directly in `{{module}}/tests/`. Move this file to `{{suggestion}}`.',
    },
    schema: [],
  },
  create(context) {
    const filename = resolve(context.filename);

    if (!filename.endsWith('.test.ts') || isEndToEndPath(filename)) return {};

    const moduleDirectory = findModuleDirectory(dirname(filename));

    if (moduleDirectory === undefined) return {};

    const testsDirectory = resolve(moduleDirectory, 'tests');

    if (dirname(filename) === testsDirectory) return {};

    const suggestion = relative(process.cwd(), resolve(testsDirectory, basename(filename)));

    return {
      Program(node) {
        context.report({
          node,
          messageId: 'misplaced',
          data: {
            module: relative(process.cwd(), moduleDirectory),
            suggestion,
          },
        });
      },
    };
  },
});
