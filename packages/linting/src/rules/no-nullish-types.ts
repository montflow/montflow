import { defineRule } from '@oxlint/plugins';

import type { ESTree } from '@oxlint/plugins';

const FUNCTION_LIKE = new Set([
  'FunctionDeclaration',
  'FunctionExpression',
  'ArrowFunctionExpression',
  'TSFunctionType',
  'TSMethodSignature',
  'TSCallSignatureDeclaration',
  'TSConstructSignatureDeclaration',
]);

/** Whether an identifier is an optional function parameter, such as `f(a?: string)`. */
function isOptionalParameter(node: ESTree.Node & { name: string; optional?: boolean }) {
  if (!node.optional) return false;

  const { parent } = node;

  if (parent === null) return false;

  const owner = parent.type === 'TSParameterProperty' ? parent.parent : parent;

  return owner !== null && FUNCTION_LIKE.has(owner.type);
}

export const noNullishTypesRule = defineRule({
  meta: {
    type: 'problem',
    docs: {
      description:
        'Disallow nullish types and optional declarations; represent absent values with Effect Option.',
    },
    messages: {
      nullish:
        'Do not use `{{type}}` in a type. Use Effect `Option.Option<T>` for absence or `Result.Result<T, E>` for an expected failure.',
      optional:
        'Do not mark this declaration optional. Represent its absence with `Option.Option<T>` from Effect.',
    },
  },
  create(context) {
    const reportOptional = (node: ESTree.Node & { optional?: boolean }) => {
      if (node.optional) context.report({ node, messageId: 'optional' });
    };

    return {
      TSNullKeyword(node) {
        context.report({ node, messageId: 'nullish', data: { type: 'null' } });
      },
      TSUndefinedKeyword(node) {
        context.report({ node, messageId: 'nullish', data: { type: 'undefined' } });
      },
      TSPropertySignature: reportOptional,
      TSMethodSignature: reportOptional,
      PropertyDefinition: reportOptional,
      AccessorProperty: reportOptional,
      MethodDefinition: reportOptional,
      TSOptionalType(node) {
        context.report({ node, messageId: 'optional' });
      },
      Identifier(node) {
        if (isOptionalParameter(node)) context.report({ node, messageId: 'optional' });
      },
    };
  },
});
