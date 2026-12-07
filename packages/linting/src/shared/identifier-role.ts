import type { ESTree } from '@oxlint/plugins';

/** Whether an identifier names a property (`x.name`, `{ name: ... }`) rather than referring to a binding. */
export function isPropertyName(node: ESTree.Node & { name: string }): boolean {
  const parent = node.parent;

  if (parent === null) return false;

  if (parent.type === 'MemberExpression') return parent.property === node && !parent.computed;

  if (parent.type === 'Property') {
    return parent.key === node && !parent.computed && parent.value !== node;
  }

  return false;
}
