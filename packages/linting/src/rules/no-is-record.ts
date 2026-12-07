import { defineRule } from '@oxlint/plugins';

export const noIsRecordRule = defineRule({
  meta: {
    type: 'problem',
    docs: {
      description: 'Use Effect Schema instead of isRecord.',
    },
    messages: {
      useSchema:
        'Do not use isRecord. Validate record-shaped values with Effect Schema.Record and Schema.is.',
    },
  },
  createOnce(context) {
    return {
      CallExpression(node) {
        const callee = node.callee;

        if (callee.type === 'Identifier' && callee.name === 'isRecord') {
          context.report({ node, messageId: 'useSchema' });
        }
      },
    };
  },
});
