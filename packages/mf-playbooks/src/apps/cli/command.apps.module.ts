import { Effect, Option, Record } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';
import {
  checkFailed,
  defineCommand,
  defineOutput,
  resolveOutputFields,
  respond,
  usage,
  type CommandFailure,
  type OutputFlags,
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

const sourceFlag = optionalString('source', 'Keep one store only: shipped or extension.');

const nameFlag = optionalString(
  'name',
  'Keep names matching a glob: * any run of characters, ? one character.',
);

const namesOnlyFlag = optionalBoolean('names-only', 'Print only each name. Same as --fields name.');

const sectionFlag = optionalString('section', 'Print only the section under this heading text.');

const deepFlag = optionalBoolean(
  'deep',
  'Also print every descendant playbook body after the playbook that brings it in.',
);

const skipFlag = optionalString(
  'skip',
  'With --deep, leave out these comma-separated descendant bodies; the footer marks them skipped.',
);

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
  (fix: string, usageFix: string = fix) =>
  (message: string): CommandFailure =>
    message.startsWith('usage:') ? usage(message, usageFix) : checkFailed(message, fix);

const namesArgument = Argument.String('names').pipe(
  Argument.withDescription('Playbook name or comma-separated names (e.g. feature,opening-a-pr).'),
);

/** The list-only flags: they filter the index, so a show never takes them. */
interface ListFlags {
  readonly source: Option.Option<string>;
  readonly name: Option.Option<string>;
  readonly namesOnly: boolean;
}

const SOURCE_FIX = '--source shipped|extension';

const isSource = (value: string): value is Extension.Source['kind'] =>
  value === 'shipped' || value === 'extension';

/** Print the index, filtered by the list flags. Validation runs before any store read. */
const runList = (root: string, flags: ListFlags, output: OutputFlags) =>
  Effect.gen(function* () {
    const source = Option.getOrUndefined(flags.source);

    if (source !== undefined && !isSource(source)) {
      return yield* Effect.fail(usage(`unknown source: ${source}`, SOURCE_FIX));
    }

    if (flags.namesOnly && output.fields !== undefined) {
      return yield* Effect.fail(
        usage(
          '--names-only and --fields cannot be combined',
          'drop one of --names-only or --fields',
        ),
      );
    }

    const rows = yield* Engines.list(root, {
      source,
      name: Option.getOrUndefined(flags.name),
    }).pipe(Effect.mapError(failure('mf playbooks list')));

    const shown = flags.namesOnly ? { ...output, fields: ['name'] } : output;

    yield* respond(LIST_OUTPUT, listRows(rows), shown);
  });

/** Refuse the list-only flags on a show, naming the list form they belong to. */
const refuseListFlags = (flags: ListFlags) =>
  Effect.gen(function* () {
    if (Option.isSome(flags.source) || Option.isSome(flags.name) || flags.namesOnly) {
      return yield* Effect.fail(
        usage(
          `--source, --name, and --names-only filter the list, not a show (${INVOCATION} list)`,
          `${INVOCATION} list --help`,
        ),
      );
    }
  });

/** The show-only flags, shared by `show` and the positional shorthand. */
interface ShowFlags {
  readonly section: Option.Option<string>;
  readonly deep: boolean;
  readonly skip: Option.Option<string>;
}

/** Print the playbook tree, or one heading section of a single playbook. */
const runShow = (root: string, names: string, flags: ShowFlags) =>
  Option.match(flags.section, {
    onNone: () =>
      Engines.show(root, names, {
        invocation: INVOCATION,
        deep: flags.deep,
        skip: Option.getOrUndefined(flags.skip),
      }).pipe(
        Effect.mapError(failure('mf playbooks list', `${INVOCATION} show --help`)),
        Effect.flatMap(writeRaw),
      ),
    onSome: (heading) =>
      flags.deep || Option.isSome(flags.skip)
        ? Effect.fail(
            usage(
              '--section prints one section; it cannot be combined with --deep or --skip',
              `${INVOCATION} show --help`,
            ),
          )
        : runSection(root, names, heading),
  });

/** One heading section of one playbook, raw Markdown with a trailing newline. */
const runSection = (root: string, names: string, heading: string) =>
  Effect.gen(function* () {
    const picked = Engines.parseNames(names);
    const name = picked[0];

    if (picked.length !== 1 || name === undefined) {
      return yield* Effect.fail(
        usage(
          `--section takes exactly one playbook (${INVOCATION} show <name> --section "<heading>")`,
          `${INVOCATION} show <name> --section "${heading}"`,
        ),
      );
    }

    const text = yield* Engines.section(root, name, heading).pipe(
      Effect.mapError(failure('mf playbooks list')),
    );

    if (text === undefined) {
      return yield* Effect.fail(
        checkFailed(`no section "${heading}" in ${name}`, `${INVOCATION} show ${name}`),
      );
    }

    yield* writeRaw(`${text}\n`);
  });

const DESCRIPTION = 'What the playbook is for, as `list` prints it.';

const BODY =
  'Markdown after the frontmatter: one `# Title`, then the steps. With --extends, only the lines appended under `## Local additions`. Write --body=<markdown> when it starts with -.';

const KIND = `One of: ${Playbook.KINDS.join(', ')}. --kind= drops it.`;

const EXTENDS =
  'A shipped playbook this extension appends its body to and unions its lists with, instead of adding or replacing one. --extends= drops it.';

/** One flag per reference list, each a comma-separated value. */
const LIST_FLAGS = {
  skills: optionalString(
    'skills',
    'Comma-separated skills under .agents/skills this playbook loads. --skills= clears the list.',
  ),
  principles: optionalString(
    'principles',
    'Comma-separated principles this playbook applies. --principles= clears the list.',
  ),
  traits: optionalString(
    'traits',
    'Comma-separated repository traits this playbook checks. --traits= clears the list.',
  ),
  playbooks: optionalString(
    'playbooks',
    'Comma-separated playbooks this playbook runs. --playbooks= clears the list.',
  ),
};

/** The reference lists the caller supplied, each split on commas. */
const listsOf = (flags: {
  readonly [Key in Playbook.ReferenceField]: Option.Option<string>;
}): Partial<Pick<Playbook.Draft, Playbook.ReferenceField>> =>
  Object.fromEntries(
    Playbook.REFERENCE_FIELDS.flatMap((key) =>
      Option.match(flags[key], {
        onNone: () => [],
        onSome: (value) => [[key, Engines.parseNames(value)]],
      }),
    ),
  );

const extensionName = Argument.String('name').pipe(
  Argument.withDescription('Extension name: lowercase words joined by single hyphens.'),
);

const refused = ({ message, fix }: Engines.Refusal) => checkFailed(message, fix);

export const makeCommand = () => {
  const listCommand = defineCommand(
    'list',
    {
      description:
        'Print the index: one record per playbook. A row from the extension store names its source. Filter with --source, --name, --names-only.',
      output: LIST_OUTPUT,
      config: {
        source: sourceFlag,
        name: nameFlag,
        namesOnly: namesOnlyFlag,
        dir: dirFlag,
      },
    },
    (input) => runList(rootOf(input.dir), input, input.output),
  );

  const showCommand = defineCommand(
    'show',
    {
      description:
        'Print one or more playbooks (comma-separated) without YAML frontmatter, followed by one required-context footer for the whole playbooks: tree: principles, optional traits, and skills from every node, every descendant playbook, and cycle warnings. --deep also prints each descendant body; --skip <a,b> leaves those out (with --deep only). With --section, prints one heading section of a single playbook. Raw Markdown: ignores --json, --fields, and --count.',
      output: SHOW_OUTPUT,
      config: {
        names: namesArgument,
        section: sectionFlag,
        deep: deepFlag,
        skip: skipFlag,
        dir: dirFlag,
      },
    },
    (input) => runShow(rootOf(input.dir), input.names, input),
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

  const createCommand = defineCommand(
    'create',
    {
      description: `Write a new extension to ${Playbook.EXTENSION_DIR.join('/')}/<name>/${Playbook.FILE}. Refuses a name the extension store already holds. Verifies the document first and writes nothing on an error. Prints the saved entry as list does.`,
      output: LIST_OUTPUT,
      config: {
        name: extensionName,
        description: Flag.String('description').pipe(Flag.withDescription(DESCRIPTION)),
        body: Flag.String('body').pipe(Flag.withDescription(BODY)),
        kind: optionalString('kind', KIND),
        extends: optionalString('extends', EXTENDS),
        ...LIST_FLAGS,
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        yield* resolveOutputFields(LIST_OUTPUT, input.output);

        const rows = yield* Engines.create(rootOf(input.dir), {
          name: input.name,
          description: input.description,
          body: input.body,
          kind: Option.getOrUndefined(input.kind),
          extends: Option.getOrUndefined(input.extends),
          skills: [],
          principles: [],
          traits: [],
          playbooks: [],
          ...listsOf(input),
        }).pipe(Effect.mapError(refused));

        yield* respond(LIST_OUTPUT, listRows(rows), input.output);
      }),
  );

  const modifyCommand = defineCommand(
    'modify',
    {
      description:
        'Replace the supplied fields of an existing extension and keep the rest. Refuses a name with no extension. Verifies the document first and writes nothing on an error; the same values again leave the file unchanged. Prints the saved entry as list does.',
      output: LIST_OUTPUT,
      config: {
        name: extensionName,
        description: optionalString('description', DESCRIPTION),
        body: optionalString('body', BODY),
        kind: optionalString('kind', KIND),
        extends: optionalString('extends', EXTENDS),
        ...LIST_FLAGS,
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        yield* resolveOutputFields(LIST_OUTPUT, input.output);

        const patch: Engines.Patch = {
          ...Record.getSomes({
            description: input.description,
            body: input.body,
            kind: input.kind,
            extends: input.extends,
          }),
          ...listsOf(input),
        };

        if (Object.keys(patch).length === 0) {
          return yield* Effect.fail(
            usage('Supply at least one field to replace.', `${INVOCATION} modify --help`),
          );
        }

        const rows = yield* Engines.modify(rootOf(input.dir), input.name, patch).pipe(
          Effect.mapError(refused),
        );

        yield* respond(LIST_OUTPUT, listRows(rows), input.output);
      }),
  );

  return defineCommand(
    'playbooks',
    {
      description:
        'Inspect and verify playbooks from .agents/@montflow/playbooks (extensions in .agents/@montflow/playbooks/extensions win over shipped copies). Run `mf playbooks <names>` or `list`, `show`, `verify`. Write extensions with `create` and `modify`.',
      output: LIST_OUTPUT,
      config: {
        names: Argument.String('names').pipe(
          Argument.withDescription(
            'Shorthand for `show <names>`: playbook name or comma-separated names. Without it, the same as `list`.',
          ),
          Argument.optional,
        ),
        source: sourceFlag,
        name: nameFlag,
        namesOnly: namesOnlyFlag,
        section: sectionFlag,
        deep: deepFlag,
        skip: skipFlag,
        dir: dirFlag,
      },
    },
    (input) =>
      Option.match(input.names, {
        onNone: () =>
          Option.isSome(input.section) || input.deep || Option.isSome(input.skip)
            ? Effect.fail(
                usage(
                  `--section, --deep, and --skip need a playbook name (${INVOCATION} <name> --deep)`,
                  `${INVOCATION} show --help`,
                ),
              )
            : runList(rootOf(input.dir), input, input.output),
        onSome: (names) =>
          refuseListFlags(input).pipe(
            Effect.flatMap(() => runShow(rootOf(input.dir), names, input)),
          ),
      }),
  ).pipe(
    Command.withSubcommands([
      listCommand,
      showCommand,
      verifyCommand,
      createCommand,
      modifyCommand,
    ]),
    Command.provide(Engines.Live),
  );
};
