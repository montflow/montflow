import { defineRule } from '@oxlint/plugins';

import { isGlobalIdentifier } from '../shared/effect-services.ts';

/**
 * Imports of Bun built-ins are banned by `no-restricted-imports`. This rule
 * covers the Bun global, which an import ban cannot see.
 */
export const noBunGlobalRule = defineRule({
  meta: {
    type: 'problem',
    docs: {
      description: 'Disallow the Bun global; use the Effect service that wraps it.',
    },
    messages: {
      bunGlobal:
        'Do not call `Bun.{{member}}` directly. Use the Effect service that wraps it (FileSystem, ChildProcessSpawner, Config), provided by `BunServices` at the composition root.',
    },
  },
  create(context) {
    return {
      MemberExpression(node) {
        if (!isGlobalIdentifier(context.sourceCode, node.object, 'Bun')) return;

        const member =
          !node.computed && node.property.type === 'Identifier' ? node.property.name : '*';

        context.report({ node, messageId: 'bunGlobal', data: { member } });
      },
    };
  },
});
