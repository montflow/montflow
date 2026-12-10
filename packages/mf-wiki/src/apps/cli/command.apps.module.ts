import { Effect, Option } from 'effect';
import { Command } from 'effect/cli';
import { checkFailed, defineCommand, defineOutput, respond, usage, type Row } from '@montflow/cli';
import { optionalString } from '@montflow/version/cli';
import * as Wiki from '../../modules/wiki/index.js';

const INVOCATION = 'mf wiki';

const dirFlag = optionalString('dir', 'Repository root. Defaults to the working directory.');

const rootOf = (dir: Option.Option<string>): string => Option.getOrUndefined(dir) ?? process.cwd();

const VERIFY_OUTPUT = defineOutput({
  file: { type: 'string', description: 'The wiki page the finding is about.' },
  check: {
    type: 'string',
    description: 'index, index-links, relative-links, or forbidden-sections.',
  },
  message: { type: 'string', description: 'What is wrong.' },
});

const USAGE_OUTPUT = defineOutput({});

export const makeCommand = () => {
  const verifyCommand = defineCommand(
    'verify',
    {
      description:
        'Verify every wiki page: the root wiki/ and each packages/*/wiki/. Checks that index.md links every page, that relative links resolve, and that no forbidden section appears. Read-only. One row per finding; non-zero on any finding.',
      output: VERIFY_OUTPUT,
      config: { dir: dirFlag },
    },
    (input) =>
      Effect.gen(function* () {
        const findings = yield* Wiki.verify(rootOf(input.dir)).pipe(
          Effect.mapError((error) => checkFailed(error.message, `${INVOCATION} verify`)),
        );

        const rows = findings.map((finding): Row<typeof VERIFY_OUTPUT> => ({
          file: finding.file,
          check: finding.check,
          message: finding.message,
        }));

        yield* respond(VERIFY_OUTPUT, rows, input.output);

        if (findings.length > 0) {
          return yield* Effect.fail(
            checkFailed(
              `${findings.length} wiki ${findings.length === 1 ? 'finding' : 'findings'}`,
              `${INVOCATION} verify`,
            ),
          );
        }
      }),
  );

  return defineCommand(
    'wiki',
    {
      description:
        'Mechanically verify wiki pages in the root wiki/ and every packages/*/wiki/. Read-only.',
      output: USAGE_OUTPUT,
      config: {},
    },
    () => Effect.fail(usage(`usage: ${INVOCATION} verify [--dir <root>]`, `${INVOCATION} --help`)),
  ).pipe(Command.withSubcommands([verifyCommand]));
};
