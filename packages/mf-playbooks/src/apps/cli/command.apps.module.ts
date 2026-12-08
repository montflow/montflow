import { Effect, Option } from 'effect';
import { Argument, Command } from 'effect/cli';
import {
  checkFailed,
  defineCommand,
  defineOutput,
  respond,
  usage,
  type CommandFailure,
  type Row,
} from '@montflow/cli';
import { optionalBoolean, optionalString } from '@montflow/version/cli';
import * as Extension from '../../modules/extension/index.js';
import * as Playbook from '../../modules/playbook/index.js';
import * as Engines from './engines.apps.module.js';

const INVOCATION = 'mf playbooks';

const writeRaw = (text: string): Effect.Effect<void> =>
  Effect.sync(() => {
    process.stdout.write(text);
  });

const dirFlag = optionalString('dir', 'Workspace root. Defaults to the working directory.');

const rootOf = (dir: Option.Option<string>): string => Option.getOrUndefined(dir) ?? process.cwd();

const LIST_OUTPUT = defineOutput({
  name: { type: 'string', description: 'Playbook name.' },
  description: { type: 'string', description: 'What the playbook is for.' },
  source: {
    type: 'string',
    description: 'shipped, extension, or extension with replaces=/extends=.',
  },
  path: { type: 'string', description: 'Workspace-relative PLAYBOOK.md path.', verbose: true },
});

const VERIFY_OUTPUT = defineOutput({
  level: { type: 'string', description: 'error or warn.' },
  name: { type: 'string', description: 'Playbook name.' },
  field: { type: 'string', description: 'The frontmatter field the finding is about.' },
  message: { type: 'string', description: 'What is wrong.' },
});

/** Show prints a Markdown body, not records, so it declares no fields. */
const SHOW_OUTPUT = defineOutput({});

/** Workspace-relative path of one playbook file: the extension store's for an extension. */
const pathOf = (row: Engines.ListRow): string =>
  `${(row.source.kind === 'shipped' ? Playbook.STORE_DIR : Playbook.EXTENSION_DIR).join('/')}/${row.name}/${Playbook.FILE}`;

const listRows = (rows: ReadonlyArray<Engines.ListRow>): ReadonlyArray<Row<typeof LIST_OUTPUT>> =>
  rows.map((row) => ({
    name: row.name,
    description: row.description,
    source: Extension.provenance(row.source, row.name).replace(/^source=/, ''),
    path: pathOf(row),
  }));

const verifyRows = (report: Engines.VerifyReport): ReadonlyArray<Row<typeof VERIFY_OUTPUT>> =>
  report.entries.flatMap((entry) =>
    entry.result.issues.map((issue) => ({
      level: Playbook.isError(issue) ? 'error' : 'warn',
      name: entry.name,
      field: issue.field,
      message: issue.message,
    })),
  );

/** Engine failures are plain strings; a `usage:` message is a usage error. */
const failure =
  (fix: string) =>
  (message: string): CommandFailure =>
    message.startsWith('usage:') ? usage(message, fix) : checkFailed(message, fix);

const namesArgument = Argument.String('names').pipe(
  Argument.withDescription('Playbook name or comma-separated names (e.g. feature,opening-a-pr).'),
);

export const makeCommand = () => {
  const listCommand = defineCommand(
    'list',
    {
      description:
        'Print the index: one record per playbook. A row from the extension store names its source.',
      output: LIST_OUTPUT,
      config: { dir: dirFlag },
    },
    (input) =>
      Engines.list(rootOf(input.dir)).pipe(
        Effect.mapError(failure('mf playbooks list')),
        Effect.flatMap((rows) => respond(LIST_OUTPUT, listRows(rows), input.output)),
      ),
  );

  const showCommand = defineCommand(
    'show',
    {
      description:
        'Print one or more playbooks (comma-separated) without YAML frontmatter, followed by a required-context footer when references exist. Raw Markdown: ignores --json, --fields, and --count.',
      output: SHOW_OUTPUT,
      config: { names: namesArgument, dir: dirFlag },
    },
    (input) =>
      Engines.show(rootOf(input.dir), input.names, INVOCATION).pipe(
        Effect.mapError(failure('mf playbooks list')),
        Effect.flatMap(writeRaw),
      ),
  );

  const verifyCommand = defineCommand(
    'verify',
    {
      description:
        'Mechanically verify playbook files, shipped and extension. Checks kind, DAG cycles, and references. Non-zero on any error.',
      output: VERIFY_OUTPUT,
      config: {
        name: Argument.String('name').pipe(
          Argument.withDescription('Playbook name. Omit to verify the whole store.'),
          Argument.optional,
        ),
        all: optionalBoolean('all', 'Verify every playbook, shipped and extension.'),
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        const report = yield* Engines.verify(rootOf(input.dir), {
          name: Option.getOrUndefined(input.name),
          all: input.all,
          invocation: INVOCATION,
        }).pipe(Effect.mapError(failure('mf playbooks verify --all --human')));

        yield* respond(VERIFY_OUTPUT, verifyRows(report), input.output);

        if (report.issueCount > 0) {
          return yield* Effect.fail(
            checkFailed(`${report.issueCount} error(s)`, 'mf playbooks verify --all --human'),
          );
        }
      }),
  );

  return defineCommand(
    'playbooks',
    {
      description:
        'Inspect and verify playbooks from .agents/@montflow/playbooks (extensions in .agents/@montflow/playbooks/extensions win over shipped copies). Run `mf playbooks <names>` or `list`, `show`, `verify`.',
      output: LIST_OUTPUT,
      config: {
        names: Argument.String('names').pipe(
          Argument.withDescription(
            'Shorthand for `show <names>`: playbook name or comma-separated names.',
          ),
          Argument.optional,
        ),
        dir: dirFlag,
      },
    },
    (input) =>
      Option.match(input.names, {
        onNone: () =>
          Engines.list(rootOf(input.dir)).pipe(
            Effect.mapError(failure('mf playbooks list')),
            Effect.flatMap((rows) => respond(LIST_OUTPUT, listRows(rows), input.output)),
          ),
        onSome: (names) =>
          Engines.show(rootOf(input.dir), names, INVOCATION).pipe(
            Effect.mapError(failure('mf playbooks list')),
            Effect.flatMap(writeRaw),
          ),
      }),
  ).pipe(
    Command.withSubcommands([listCommand, showCommand, verifyCommand]),
    Command.provide(Engines.Live),
  );
};
