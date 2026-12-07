import type { ESTree, Scope, SourceCode } from '@oxlint/plugins';

type Binding = NonNullable<ReturnType<Scope['set']['get']>>;

/**
 * The declared binding that `name` resolves to from `node`, or null when the
 * name is not declared in any enclosing scope (a runtime global).
 */
export function resolveBinding(
  sourceCode: SourceCode,
  node: ESTree.Node,
  name: string,
): Binding | null {
  let scope: Scope | null = sourceCode.getScope(node);

  while (scope !== null) {
    const variable = scope.set.get(name);

    if (variable !== undefined && variable.defs.length > 0) return variable;

    scope = scope.upper;
  }

  return null;
}

/** Whether `name` is declared by an import from a module matching `source`. */
export function isImportedFrom(
  sourceCode: SourceCode,
  node: ESTree.Node,
  name: string,
  source: RegExp,
): boolean {
  const variable = resolveBinding(sourceCode, node, name);

  if (variable === null) return false;

  return variable.defs.some((definition) => {
    if (definition.type !== 'ImportBinding') return false;

    const declaration = definition.parent;

    return (
      declaration !== null &&
      declaration.type === 'ImportDeclaration' &&
      source.test(declaration.source.value)
    );
  });
}
