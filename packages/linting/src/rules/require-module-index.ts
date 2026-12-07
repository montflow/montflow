import { Effect, Path } from 'effect';

import { defineRule } from '@oxlint/plugins';

import type { ESTree } from '@oxlint/plugins';

function toModuleName(path: Path.Path, directory: string) {
  return path
    .basename(directory)
    .split(/[^a-zA-Z0-9]+/)
    .filter(Boolean)
    .map((part) => `${part[0]?.toUpperCase() ?? ''}${part.slice(1)}`)
    .join('');
}

function toImportPath(path: Path.Path, value: string) {
  const normalized = value.split(path.sep).join('/');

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
    const path = Effect.service(Path.Path).pipe(Effect.provide(Path.layer), Effect.runSync);

    const checkSource = (sourceNode: ESTree.StringLiteral) => {
      const source = sourceNode.value;

      if (!source.startsWith('.') || !source.endsWith('.module.ts')) return;

      if (path.basename(context.filename).endsWith('.module.ts')) return;

      const importerDirectory = path.dirname(context.filename);
      const implementationPath = path.resolve(importerDirectory, source);
      const implementationDirectory = path.dirname(implementationPath);

      if (
        path.basename(context.filename) === 'index.ts' &&
        path.resolve(importerDirectory) === implementationDirectory
      ) {
        return;
      }

      const moduleName = toModuleName(path, implementationDirectory);
      const indexPath = path.relative(importerDirectory, implementationDirectory);

      const suggestion = toImportPath(
        path,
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
