import { defineRule } from '@oxlint/plugins';

const INDEX_FILE = /(?:^|[\\/])index\.ts$/u;

export const indexStarExportsRule = defineRule({
  meta: {
    type: 'problem',
    docs: {
      description: "An index.ts only re-exports with 'export * from' or 'export * as Name from'.",
    },
    messages: {
      named:
        "Use `export * from '...'` or `export * as Name from '...'` in an index.ts. Never list names. Drop the `export` from anything the module should not expose.",
      other:
        "An index.ts holds only `export * from '...'` and `export * as Name from '...'`. Move this into a module file.",
    },
    schema: [],
  },
  create(context) {
    if (!INDEX_FILE.test(context.filename)) return {};

    return {
      Program(program) {
        for (const statement of program.body) {
          if (statement.type === 'ExportAllDeclaration') continue;

          if (
            statement.type === 'ExportDefaultDeclaration' ||
            (statement.type === 'ExportNamedDeclaration' && statement.declaration === null)
          ) {
            context.report({ node: statement, messageId: 'named' });

            continue;
          }

          context.report({ node: statement, messageId: 'other' });
        }
      },
    };
  },
});
