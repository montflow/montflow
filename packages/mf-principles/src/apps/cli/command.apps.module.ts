import { Effect, Option, Record } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';
import {
  checkFailed,
  defineCommand,
  defineOutput,
  resolveOutputFields,
  respond,
  sectionOf,
  usage,
  type Row,
} from '@montflow/cli';
import { optionalBoolean, optionalString } from '@montflow/version/cli';
import * as Extension from '../../modules/extension/index.js';
import * as Principle from '../../modules/principle/index.js';
import * as Engines from './engines.apps.module.js';

const INVOCATION = 'mf principles';

const dirFlag = optionalString('dir', 'Workspace root. Defaults to the working directory.');

const namesOnlyFlag = optionalBoolean('names-only', 'Print only each name. Same as --fields name.');

const sourceFlag = optionalString('source', 'Keep one store only: shipped or extension.');

const nameFlag = optionalString(
  'name',
  'Keep names matching a glob: * any run of characters, ? one character.',
);

const rootOf = (dir: Option.Option<string>): string => Option.getOrUndefined(dir) ?? process.cwd();

const writeRaw = (text: string): Effect.Effect<void> =>
  Effect.sync(() => {
    process.stdout.write(text);
  });

const namesArgument = Argument.String('names').pipe(
  Argument.withDescription('One principle slug or comma-separated slugs (e.g. a,b,c).'),
);

const LIST_OUTPUT = defineOutput({
  name: { type: 'string', description: 'Principle name.' },
  source: { type: 'string', description: 'shipped or extension.' },
  mode: {
    type: 'string',
    description: 'How an extension applies: adds, replaces, or extends. Empty when shipped.',
  },
  extends: { type: 'string', description: 'The principle an extending extension targets.' },
  description: { type: 'string', description: 'The principle trigger line.' },
  path: { type: 'string', description: 'Workspace-relative principle file.', verbose: true },
});

const VERIFY_OUTPUT = defineOutput({
  level: { type: 'string', description: 'error or warn.' },
  name: { type: 'string', description: 'Principle name, or extension/<name>.' },
  field: { type: 'string', description: 'The field the finding is about.' },
  message: { type: 'string', description: 'What is wrong.' },
});

/** Raw document output: a Markdown body, not records. */
const RAW_OUTPUT = defineOutput({});

/** Workspace-relative path of one principle file: the extension store's for an extension. */
const pathOf = (row: Engines.ListRow): string =>
  `${(row.source.kind === 'shipped' ? Principle.STORE_DIR : Principle.EXTENSION_DIR).join('/')}/${row.name}/${Principle.FILE}`;

const listRow = (row: Engines.ListRow): Row<typeof LIST_OUTPUT> => ({
  name: row.name,
  source: row.source.kind,
  mode: row.source.kind === 'shipped' ? '' : row.source.mode,
  extends:
    row.source.kind === 'extension' && row.source.mode === 'extends' ? row.source.target : '',
  description: row.description,
  path: pathOf(row),
});

/**
 * Body-only text for one or more principles. A single principle prints its
 * body with a trailing newline; several are divided with a provenance header
 * comment and a `---` line.
 */
const renderShow = (entries: ReadonlyArray<Engines.ShowEntry>): string => {
  if (entries.length === 0) return '';

  if (entries.length === 1) return `${entries[0]?.body ?? ''}\n`;

  const sections = entries.map(
    (entry) =>
      `<!-- principle: ${entry.name} (${Extension.provenance(entry.source, entry.name)}) -->\n${entry.body}`,
  );

  return `${sections.join('\n\n---\n\n')}\n`;
};

const runShow = (root: string, names: string) =>
  Engines.show(root, names, INVOCATION).pipe(
    Effect.mapError((message) => checkFailed(message, `${INVOCATION} list`)),
    Effect.flatMap((entries) => writeRaw(renderShow(entries))),
  );

/** The one heading section of one principle, raw Markdown with a trailing newline. */
const runSection = (root: string, names: string, heading: string) =>
  Effect.gen(function* () {
    if (names.includes(',')) {
      return yield* Effect.fail(
        usage(
          `--section takes one principle, not several (${INVOCATION} show <name>)`,
          `${INVOCATION} show <name> --section "${heading}"`,
        ),
      );
    }

    const entries = yield* Engines.show(root, names, INVOCATION).pipe(
      Effect.mapError((message) => checkFailed(message, `${INVOCATION} list`)),
    );

    const [entry] = entries;
    const text = entry === undefined ? undefined : sectionOf(entry.body, heading);

    if (text === undefined) {
      return yield* Effect.fail(
        checkFailed(
          `no section "${heading}" in ${entry?.name ?? names}`,
          `${INVOCATION} show ${entry?.name ?? names}`,
        ),
      );
    }

    yield* writeRaw(`${text}\n`);
  });

const DESCRIPTION = 'The trigger line `list` prints: `Apply when …`.';

const BODY =
  'Markdown after the frontmatter: one `# Title`, then the rule. With --extends, only the lines appended under `## Local additions`. Write --body=<markdown> when it starts with -.';

const EXTENDS =
  'A shipped principle this extension appends its body to, instead of adding or replacing one. --extends= drops it.';

const extensionName = Argument.String('name').pipe(
  Argument.withDescription('Extension name: lowercase words joined by single hyphens.'),
);

const refused = ({ message, fix }: Engines.Refusal) => checkFailed(message, fix);

export const makeCommand = () => {
  const listCommand = defineCommand(
    'list',
    {
      description:
        'Print the index: one record per principle. A row from the extension store names its source, mode and target.',
      output: LIST_OUTPUT,
      config: {
        source: sourceFlag,
        name: nameFlag,
        namesOnly: namesOnlyFlag,
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        const source = Option.getOrUndefined(input.source);

        if (source !== undefined && source !== 'shipped' && source !== 'extension') {
          return yield* Effect.fail(
            usage(`unknown source: ${source}`, '--source shipped|extension'),
          );
        }

        if (input.namesOnly && input.output.fields !== undefined) {
          return yield* Effect.fail(
            usage(
              '--names-only and --fields cannot be combined',
              'drop one of --names-only or --fields',
            ),
          );
        }

        const rows = yield* Engines.list(rootOf(input.dir), {
          source,
          name: Option.getOrUndefined(input.name),
        }).pipe(Effect.mapError((message) => checkFailed(message, `${INVOCATION} verify`)));

        const output = input.namesOnly ? { ...input.output, fields: ['name'] } : input.output;

        yield* respond(LIST_OUTPUT, rows.map(listRow), output);
      }),
  );

  const showCommand = defineCommand(
    'show',
    {
      description:
        'Print one or more principles (body only, YAML frontmatter stripped). Accepts a single slug or comma-separated slugs. With --section, prints one heading section of a single principle. Raw Markdown: ignores --json, --fields, and --count.',
      output: RAW_OUTPUT,
      config: {
        names: namesArgument,
        section: optionalString('section', 'Print only the section under this heading text.'),
        dir: dirFlag,
      },
    },
    (input) =>
      Option.match(input.section, {
        onNone: () => runShow(rootOf(input.dir), input.names),
        onSome: (heading) => runSection(rootOf(input.dir), input.names, heading),
      }),
  );

  const verifyCommand = defineCommand(
    'verify',
    {
      description:
        'Mechanically verify principle files, shipped and extension. One row per error or warning; passing entries print nothing. Non-zero on any error.',
      output: VERIFY_OUTPUT,
      config: {
        name: Argument.String('name').pipe(
          Argument.withDescription('Principle name. Omit to verify the whole store.'),
          Argument.optional,
        ),
        all: optionalBoolean('all', 'Verify every principle, shipped and extension.'),
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        const name = Option.getOrUndefined(input.name);

        if (input.all && name !== undefined) {
          return yield* Effect.fail(
            usage(
              `pass either <name> or --all, not both (${INVOCATION} verify <name>)`,
              `${INVOCATION} verify ${name}`,
            ),
          );
        }

        const report = yield* Engines.verify(rootOf(input.dir), {
          name,
          all: input.all,
          invocation: INVOCATION,
        }).pipe(Effect.mapError((message) => checkFailed(message, `${INVOCATION} list`)));

        const rows = report.entries.flatMap((entry) =>
          entry.result.issues.map((issue): Row<typeof VERIFY_OUTPUT> => ({
            level: Principle.isError(issue) ? 'error' : 'warn',
            name: entry.name,
            field: issue.field,
            message: issue.message,
          })),
        );

        yield* respond(VERIFY_OUTPUT, rows, input.output);

        if (report.issueCount > 0) {
          return yield* Effect.fail(
            checkFailed(
              `${report.issueCount} principle ${report.issueCount === 1 ? 'error' : 'errors'}`,
              `${INVOCATION} verify --all`,
            ),
          );
        }
      }),
  );

  const createCommand = defineCommand(
    'create',
    {
      description: `Write a new extension to ${Principle.EXTENSION_DIR.join('/')}/<name>/${Principle.FILE}. Refuses a name the extension store already holds. Verifies the document first and writes nothing on an error. Prints the saved entry as list does.`,
      output: LIST_OUTPUT,
      config: {
        name: extensionName,
        description: Flag.String('description').pipe(Flag.withDescription(DESCRIPTION)),
        body: Flag.String('body').pipe(Flag.withDescription(BODY)),
        extends: optionalString('extends', EXTENDS),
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
          extends: Option.getOrUndefined(input.extends),
        }).pipe(Effect.mapError(refused));

        yield* respond(LIST_OUTPUT, rows.map(listRow), input.output);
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
        extends: optionalString('extends', EXTENDS),
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        yield* resolveOutputFields(LIST_OUTPUT, input.output);

        const patch = Record.getSomes({
          description: input.description,
          body: input.body,
          extends: input.extends,
        });

        if (Object.keys(patch).length === 0) {
          return yield* Effect.fail(
            usage(
              'Supply at least one of --description, --body, or --extends.',
              `${INVOCATION} modify --help`,
            ),
          );
        }

        const rows = yield* Engines.modify(rootOf(input.dir), input.name, patch).pipe(
          Effect.mapError(refused),
        );

        yield* respond(LIST_OUTPUT, rows.map(listRow), input.output);
      }),
  );

  return defineCommand(
    'principles',
    {
      description:
        'Inspect, batch-read, and verify principles in .agents/@montflow/principles, and write extensions in .agents/@montflow/principles/extensions.',
      output: RAW_OUTPUT,
      config: {
        names: namesArgument.pipe(Argument.optional),
        dir: dirFlag,
      },
    },
    (input) =>
      Option.match(input.names, {
        onNone: () =>
          Effect.fail(
            usage(
              `usage: ${INVOCATION} <names> | list | show <names> | verify [name] | create <name> | modify <name>`,
              `${INVOCATION} --help`,
            ),
          ),
        onSome: (names) => runShow(rootOf(input.dir), names),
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
