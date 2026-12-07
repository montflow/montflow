import { defineRule } from '@oxlint/plugins';

import { isPropertyName } from '../shared/identifier-role.ts';
import { resolveBinding } from '../shared/resolve-binding.ts';

import type { ESTree } from '@oxlint/plugins';

const GLOBAL_OBJECTS = new Set(['globalThis', 'self', 'window']);

const isGlobalObject = (sourceCode: Parameters<typeof resolveBinding>[0], node: ESTree.Node) =>
  node.type === 'Identifier' &&
  GLOBAL_OBJECTS.has(node.name) &&
  resolveBinding(sourceCode, node, node.name) === null;

export const noNativeJsonRule = defineRule({
  meta: {
    type: 'problem',
    docs: {
      description: 'Use Effect JSON schemas instead of the native JSON global.',
    },
    messages: {
      useEffectJson:
        'Do not use the native JSON global. Decode and encode with Schema.fromJsonString(codec) from "effect"; use Schema.fromJsonString(Schema.Json) when the shape is not known.',
    },
  },
  createOnce(context) {
    return {
      Identifier(node) {
        if (node.name !== 'JSON' || isPropertyName(node)) return;

        if (resolveBinding(context.sourceCode, node, node.name) === null) {
          context.report({ node, messageId: 'useEffectJson' });
        }
      },
      MemberExpression(node) {
        if (
          !node.computed &&
          node.property.type === 'Identifier' &&
          node.property.name === 'JSON' &&
          isGlobalObject(context.sourceCode, node.object)
        ) {
          context.report({ node, messageId: 'useEffectJson' });
        }
      },
    };
  },
});
