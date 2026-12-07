import { defineRule } from '@oxlint/plugins';

import { isPropertyName } from '../shared/identifier-role.ts';
import { resolveBinding } from '../shared/resolve-binding.ts';

const GLOBAL_OBJECTS = new Set(['globalThis', 'self', 'window']);

export const noNativeDateRule = defineRule({
  meta: {
    type: 'problem',
    docs: {
      description: 'Use Effect DateTime instead of the native Date API.',
    },
    messages: {
      useDateTime:
        'Do not use the native Date API. Use DateTime from "effect"; convert with DateTime.toDate only at an external Date boundary.',
    },
  },
  createOnce(context) {
    return {
      Identifier(node) {
        if (node.name !== 'Date' || isPropertyName(node)) return;

        // `globalThis.Date` is reported once, on the member expression below.
        if (resolveBinding(context.sourceCode, node, node.name) === null) {
          context.report({ node, messageId: 'useDateTime' });
        }
      },
      MemberExpression(node) {
        if (node.computed || node.property.type !== 'Identifier') return;

        if (node.property.name !== 'Date') return;

        const { object } = node;

        if (
          object.type === 'Identifier' &&
          GLOBAL_OBJECTS.has(object.name) &&
          resolveBinding(context.sourceCode, object, object.name) === null
        ) {
          context.report({ node, messageId: 'useDateTime' });
        }
      },
    };
  },
});
