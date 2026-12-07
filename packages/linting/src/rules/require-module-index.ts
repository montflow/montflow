import { basename, dirname, relative, resolve, sep } from 'node:path';

import { defineRule } from '@oxlint/plugins';

import type { ESTree } from '@oxlint/plugins';

function toModuleName(directory: string) {
  return basename(directory)
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => `${part[0]?.toUpperCase() ?? ''}${part.slice(1)}`)
    .join('');
}

function toImportPath(path: string) {
  const normalized = path.split(sep).join('/');

  return (() => {
    if (normalized.startsWith('.')) return normalized;

    return `./${normalized}`;
  })();
}

export const requireModuleIndexRule = defineRule({
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Require imports of module APIs through the module folder index instead of its implementation file.',
    },
    messages: {
      moduleImplementation:
        'Do not import `{{moduleName}}` directly from its implementation file. Import `{ {{moduleName}} }` from `{{suggestion}}` and access its exports through the namespace (for example, `{{moduleName}}.someExport`).',
    },
    schema: [],
  },
  create(context) {
    const checkSource = (sourceNode: ESTree.StringLiteral) => {
      const source = sourceNode.value;

      if (!source.startsWith('.') || !source.endsWith('.module.ts')) return;

      if (basename(context.filename).endsWith('.module.ts')) return;

      const importerDirectory = dirname(context.filename);
      const implementationPath = resolve(importerDirectory, source);
      const implementationDirectory = dirname(implementationPath);

      if (
        basename(context.filename) === 'index.ts' &&
        resolve(importerDirectory) === implementationDirectory
      ) {
        return;
      }

      const moduleName = toModuleName(implementationDirectory);
      const indexPath = relative(importerDirectory, implementationDirectory);

      const suggestion = toImportPath(
        (() => {
          if (indexPath) return `${indexPath}/index.ts`;

          return 'index.ts';
        })(),
      );

      context.report({
        node: sourceNode,
        messageId: 'moduleImplementation',
        data: { moduleName, suggestion },
      });
    };

    return {
      ImportDeclaration(node) {
        checkSource(node.source);
      },
      ExportNamedDeclaration(node) {
        if (node.source) checkSource(node.source);
      },
      ExportAllDeclaration(node) {
        checkSource(node.source);
      },
    };
  },
});
