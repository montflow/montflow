import { defineRule } from '@oxlint/plugins';
import type { ESTree } from '@oxlint/plugins';

export const noTryCatchRule = defineRule({
  meta: {
    type: 'suggestion',
    docs: { description: 'Model failures as typed Effect errors instead of try/catch.' },
    messages: {
      useTypedErrors:
        'Avoid try/catch. Make the operation effectful with a typed error (Effect.try / Effect.tryPromise with a tagged error, a Schema decode, or Option/Result) and handle it with Effect.catchTag or Effect.match.',
      useFinalizer:
        'Avoid try/finally. Use Effect.ensuring, Effect.onExit, or Effect.acquireRelease so cleanup is part of the Effect.',
    },
  },
  create(context) {
    return {
      TryStatement(node: ESTree.TryStatement) {
        if (node.handler === null) {
          context.report({ node, messageId: 'useFinalizer' });

          return;
        }

        context.report({ node, messageId: 'useTypedErrors' });
      },
    };
  },
});
