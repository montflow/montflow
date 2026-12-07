import type { ESTree, Scope, SourceCode } from '@oxlint/plugins';

/**
 * Whether an identifier with the given name resolves to the runtime global.
 *
 * `isGlobalReference` only recognizes declared globals (e.g. via `env`);
 * an unresolvable name also falls through to the runtime global scope, so
 * treat it as global unless a local scope owns the binding. Same fallback
 * shape as anti-slop's test-framework-object resolution.
 */
export function isGlobalIdentifier(
  sourceCode: SourceCode,
  node: ESTree.Node,
  name: string,
): boolean {
  if (node.type !== 'Identifier' || node.name !== name) return false;

  if (sourceCode.isGlobalReference(node)) return true;

  let scope: Scope | null = sourceCode.getScope(node);

  while (scope !== null) {
    if (scope.set.has(name)) return false;

    scope = scope.upper;
  }

  return true;
}
