import { defineRule, type ESTree } from '@oxlint/plugins';

type StringLiteralNode = Extract<ESTree.Node, { type: 'Literal' }> & { value: string };

const isStringLiteral = (node: ESTree.Node): node is StringLiteralNode =>
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- the AST union has no literal-value tag; the typeof check narrows Literal.value to the string shape this rule needs.
  node.type === 'Literal' && typeof node.value === 'string';

const propertyName = (node: ESTree.Node): string | undefined => {
  if (node.type === 'Identifier') return node.name;

  if (isStringLiteral(node)) return node.value;

  return undefined;
};

const literalProperties = (node: ESTree.Node) => {
  const properties = new Map<string, string>();

  if (node.type !== 'TSTypeLiteral') return properties;

  for (const member of node.members) {
    if (
      member.type !== 'TSPropertySignature' ||
      member.key.type === 'PrivateIdentifier' ||
      member.typeAnnotation?.typeAnnotation.type !== 'TSLiteralType'
    ) {
      continue;
    }

    const literal = member.typeAnnotation.typeAnnotation.literal;

    if (!isStringLiteral(literal)) continue;

    const name = propertyName(member.key);

    if (name === undefined) continue;

    properties.set(name, literal.value);
  }

  return properties;
};

const discriminants = (node: ESTree.TSUnionType) => {
  if (node.types.length < 2) return undefined;

  const variants = node.types.map(literalProperties);

  if (variants.some((properties) => properties.size === 0)) return undefined;

  const [first] = variants;

  if (first === undefined) return undefined;

  const tags: Array<string> = [];

  for (const name of first.keys()) {
    if (variants.every((properties) => properties.has(name))) {
      const values = new Set(variants.map((properties) => properties.get(name)));

      if (values.size === variants.length) tags.push(name);
    }
  }

  if (tags.length === 0) return undefined;

  return tags;
};

export const preferEffectTaggedUnionRule = defineRule({
  meta: {
    type: 'problem',
    docs: {
      description: 'Prefer Effect representations for hand-written discriminated object unions.',
    },
    messages: {
      preferSchema:
        'For schema-backed data, define each variant as a Schema.Struct and use Schema.Union(...).pipe(Schema.toTaggedUnion("{{discriminant}}")). For internal control flow, consider Data.TaggedEnum.',
      preferData:
        'For internal control flow, use Data.TaggedEnum. Use Schema.TaggedUnion when this tagged data needs runtime schema support.',
    },
  },
  createOnce(context) {
    return {
      TSUnionType(node) {
        const tags = discriminants(node);

        if (tags === undefined) return;

        const discriminant = tags[0];

        if (discriminant === undefined) return;

        if (discriminant === '_tag') {
          context.report({ node, messageId: 'preferData', data: { discriminant } });

          return;
        }

        context.report({
          node,
          messageId: 'preferSchema',
          data: { discriminant },
        });
      },
    };
  },
});
