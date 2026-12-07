import { defineRule } from '@oxlint/plugins';

import type { ESTree } from '@oxlint/plugins';

const LOG_METHODS = new Set([
  'log',
  'logTrace',
  'logDebug',
  'logInfo',
  'logWarning',
  'logError',
  'logFatal',
]);

function isEffectSource(source: string) {
  return source === 'effect' || source.startsWith('effect/');
}

function importedName(specifier: ESTree.ImportSpecifier) {
  return (() => {
    if (specifier.imported.type === 'Identifier') return specifier.imported.name;

    return specifier.imported.value;
  })();
}

function memberName(node: ESTree.MemberExpression) {
  if (!node.computed && node.property.type === 'Identifier') return node.property.name;

  if (node.computed && isStringLiteral(node.property)) {
    return node.property.value;
  }

  return null;
}

function isStringLiteral(
  node: ESTree.Node,
): node is ESTree.Node & { type: 'Literal'; value: string } {
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- the AST union has no literal-value tag; the typeof check narrows Literal.value to the string shape this rule needs.
  return node.type === 'Literal' && typeof node.value === 'string';
}

export const noLogExtraArgsRule = defineRule({
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow extra arguments to Effect.log* calls; attach structured fields with Effect.annotateLogs instead.',
    },
    messages: {
      extraArgs:
        'Pass only the log message to `{{method}}`. Move structured fields into `.pipe(Effect.annotateLogs({ ... }))` so OTLP maps them to log attributes instead of an array body.',
    },
  },
  create(context) {
    const effectObjects = new Set<string>(['Effect']);
    const logFunctions = new Set<string>();

    return {
      ImportDeclaration(node) {
        if (!isEffectSource(node.source.value)) return;

        for (const specifier of node.specifiers) {
          if (specifier.type === 'ImportNamespaceSpecifier') {
            effectObjects.add(specifier.local.name);
            continue;
          }

          if (specifier.type !== 'ImportSpecifier') continue;
          const imported = importedName(specifier);

          if (imported === 'Effect') effectObjects.add(specifier.local.name);
          else if (LOG_METHODS.has(imported)) logFunctions.add(specifier.local.name);
        }
      },
      CallExpression(node) {
        if (node.arguments.length <= 1) return;

        if (node.callee.type === 'MemberExpression') {
          if (node.callee.object.type !== 'Identifier') return;

          if (!effectObjects.has(node.callee.object.name)) return;
          const method = memberName(node.callee);

          if (method === null || !LOG_METHODS.has(method)) return;
          context.report({
            node,
            messageId: 'extraArgs',
            data: { method: `${node.callee.object.name}.${method}` },
          });

          return;
        }

        if (node.callee.type === 'Identifier' && logFunctions.has(node.callee.name)) {
          context.report({ node, messageId: 'extraArgs', data: { method: node.callee.name } });
        }
      },
    };
  },
});
