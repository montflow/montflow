import { defineRule } from '@oxlint/plugins';

import { isImportedFrom } from '../shared/resolve-binding.ts';

import type { ESTree } from '@oxlint/plugins';

const EFFECT_SOURCE = /^(?:effect|@effect\/)/;

const END_TO_END_PATH = /(?:^|[\\/])e2e[\\/]/;

const rootOf = (expression: ESTree.Node): ESTree.Node => {
  if (expression.type === 'MemberExpression') return rootOf(expression.object);

  if (expression.type === 'CallExpression') return rootOf(expression.callee);

  if (expression.type === 'ChainExpression') return rootOf(expression.expression);

  return expression;
};

export const noPromiseCatchRule = defineRule({
  meta: {
    type: 'suggestion',
    docs: {
      description:
        'Handle failures with typed Effect errors instead of Promise rejection handlers.',
    },
    messages: {
      usePromiseCatch:
        'Avoid Promise .catch. Wrap the promise with Effect.tryPromise and a tagged error, then handle it with Effect.catchTag, Effect.match, or Effect.ignoreLogged.',
      useThenRejection:
        'Avoid the rejection callback of Promise .then. Wrap the promise with Effect.tryPromise and a tagged error, then handle it with Effect.catchTag or Effect.match.',
    },
  },
  create(context) {
    if (END_TO_END_PATH.test(context.filename)) return {};

    return {
      CallExpression(node) {
        const { callee } = node;

        if (callee.type !== 'MemberExpression' || callee.computed) return;

        if (callee.property.type !== 'Identifier') return;

        const method = callee.property.name;

        const rejectionHandler =
          method === 'catch' || (method === 'then' && node.arguments.length >= 2);

        if (!rejectionHandler) return;

        const root = rootOf(callee.object);

        if (
          root.type === 'Identifier' &&
          isImportedFrom(context.sourceCode, root, root.name, EFFECT_SOURCE)
        ) {
          return;
        }

        if (method === 'catch') {
          context.report({ node, messageId: 'usePromiseCatch' });

          return;
        }

        context.report({ node, messageId: 'useThenRejection' });
      },
    };
  },
});
