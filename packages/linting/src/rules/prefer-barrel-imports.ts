import { defineRule } from '@oxlint/plugins';

type PackageRule = {
  name: string;
  barrels?: ReadonlyArray<string>;
};

type RuleOptions = {
  packages: ReadonlyArray<PackageRule>;
};

function matchesPattern(source: string, pattern: string) {
  const sourceSegments = source.split('/');
  const patternSegments = pattern.split('/');

  if (sourceSegments.length !== patternSegments.length) return false;

  for (let i = 0; i < patternSegments.length; i++) {
    if (patternSegments[i] === '*') continue;

    if (patternSegments[i] !== sourceSegments[i]) return false;
  }

  return true;
}

function isAllowedSource(source: string, barrels: ReadonlyArray<string>) {
  return barrels.some((pattern) => matchesPattern(source, pattern));
}

function nearestBarrel(source: string, barrels: ReadonlyArray<string>) {
  const segments = source.split('/');

  for (let length = segments.length; length >= 1; length--) {
    const candidate = segments.slice(0, length).join('/');

    if (isAllowedSource(candidate, barrels)) return candidate;
  }

  return segments[0] ?? '';
}

function getOptions(context: { options?: ReadonlyArray<unknown> }) {
  const option = context.options?.[0];

  if (isOptionsObject(option) && Array.isArray(option.packages)) {
    return { packages: option.packages } satisfies RuleOptions;
  }

  return { packages: [] } satisfies RuleOptions;
}

function isOptionsObject(option: unknown): option is { readonly packages?: unknown } {
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- the rule options arrive as unknown from oxlint; this check is the boundary parse of that input.
  return typeof option === 'object' && option !== null && !Array.isArray(option);
}

function findPackage(source: string, packages: ReadonlyArray<PackageRule>) {
  return packages.find(
    (packageRule) => source === packageRule.name || source.startsWith(`${packageRule.name}/`),
  );
}

export const preferBarrelImportsRule = defineRule({
  meta: {
    type: 'suggestion',
    docs: {
      description:
        "Require named imports from a package's nearest barrel instead of namespace imports or deep module paths.",
    },
    messages: {
      deepImport:
        'Import "{{source}}" from its nearest barrel "{{suggestion}}" instead of a deep module path.',
      namespaceImport:
        'Replace `import * as ... from "{{source}}"` with named imports from "{{source}}".',
    },
    schema: [
      {
        type: 'object',
        properties: {
          packages: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                barrels: {
                  type: 'array',
                  items: { type: 'string' },
                },
              },
              required: ['name'],
              additionalProperties: false,
            },
          },
        },
        required: ['packages'],
        additionalProperties: false,
      },
    ],
    defaultOptions: [{ packages: [] }],
  },
  create(context) {
    const { packages } = getOptions(context);

    return {
      ImportDeclaration(node) {
        const source = node.source.value;
        const packageRule = findPackage(source, packages);

        if (!packageRule) return;

        const barrels = packageRule.barrels;

        if (barrels && barrels.length > 0 && !isAllowedSource(source, barrels)) {
          context.report({
            node: node.source,
            messageId: 'deepImport',
            data: {
              source,
              suggestion: nearestBarrel(source, barrels),
            },
          });

          return;
        }

        for (const specifier of node.specifiers) {
          if (specifier.type !== 'ImportNamespaceSpecifier') continue;
          context.report({
            node: specifier,
            messageId: 'namespaceImport',
            data: { source },
          });
        }
      },
    };
  },
});
