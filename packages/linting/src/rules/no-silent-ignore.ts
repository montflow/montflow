import { defineRule } from '@oxlint/plugins';

import { isImportedFrom } from '../shared/resolve-binding.ts';

import type { ESTree } from '@oxlint/plugins';

const EFFECT_SOURCE = /^(?:effect|@effect\/)/;

const IGNORERS = new Set(['ignore', 'ignoreCause']);

const isLogging = (argument: ESTree.Node | undefined) => {
  if (argument === undefined || argument.type !== 'ObjectExpression') return false;

  return argument.properties.some((property) => {
    if (property.type !== 'Property' || property.computed) return false;

    if (property.key.type !== 'Identifier' || property.key.name !== 'log') return false;

    const { value } = property;

    if (value.type === 'Literal' && value.value === false) return false;

    return !(value.type === 'Identifier' && value.name === 'undefined');
  });
};

export const noSilentIgnoreRule = defineRule({
  meta: {
    type: 'problem',
    docs: { description: 'Do not drop a failure without logging it.' },
    messages: {
      logIgnored:
        'Do not ignore a failure silently. Pass { log: "Warn", message: "what failed" } to Effect.{{method}}, or log the cause with Effect.logWarning before you drop it.',
    },
  },
  create(context) {
    return {
      MemberExpression(node) {
        if (node.computed || node.property.type !== 'Identifier') return;

        const method = node.property.name;

        if (!IGNORERS.has(method)) return;

        const { object } = node;

        if (
          object.type !== 'Identifier' ||
          !isImportedFrom(context.sourceCode, object, object.name, EFFECT_SOURCE)
        ) {
          return;
        }

        const { parent } = node;

        if (
          parent.type === 'CallExpression' &&
          parent.callee === node &&
          isLogging(parent.arguments[0])
        ) {
          return;
        }

        context.report({ node, messageId: 'logIgnored', data: { method } });
      },
    };
  },
});
