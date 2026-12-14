import { commandMetaOf, type FieldSpec } from '../modules/index.js';
import { Effect, FileSystem, Option, Path } from 'effect';
import type { Command, HelpDoc } from 'effect/cli';
import { DOMAINS, type DomainId } from '../registry/domains.ts';

/** The real command tree of each domain, keyed by domain id. */
export type DomainCommands = Record<DomainId, Command.Command.Any>;

/** One generated file: its repo-relative path and exact content. */
export interface Reference {
  readonly path: string;
  readonly content: string;
}

export interface RunResult {
  readonly exitCode: 0 | 1 | 2;
  readonly stdout: string;
  readonly stderr: string;
}

const WRITE_FIX = 'bun run mf-cli-reference';

const CHECK_FIX = 'bun run mf-cli-reference:check';

type HelpDocSource = Command.Command.Any & {
  readonly buildHelpDoc: (path: ReadonlyArray<string>) => HelpDoc.HelpDoc;
};

/** The flag and argument model `--help` prints, read from the command object. */
const docsOf = (command: Command.Command.Any): HelpDoc.HelpDoc =>
  // SAFETY: every command from `Command.make` carries `buildHelpDoc`, the same
  // model `--help` renders; reading it avoids parsing help text.
  (command as HelpDocSource).buildHelpDoc([command.name]);

const descriptionOf = (command: Command.Command.Any): string =>
  commandMetaOf(command)?.description ?? command.description ?? '';

const visibleSubcommands = (command: Command.Command.Any): ReadonlyArray<Command.Command.Any> =>
  command.subcommands
    .flatMap((group) => group.commands)
    .filter((subcommand) => !subcommand.unlisted);

const textOf = (value: Option.Option<string>): string => Option.getOrElse(value, () => '');

const yesNo = (value: boolean): string => (value ? 'yes' : 'no');

/** One table cell: one line, with `|` escaped so it cannot split the row. */
const cell = (text: string): string =>
  text
    .replace(/\s+/g, ' ')
    .replace(/\s*\|\s*/g, '\\|')
    .trim();

/**
 * A Markdown table with every column padded to its widest cell, so the
 * committed file is already formatted (the repo formatter aligns tables).
 */
const table = (
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
): ReadonlyArray<string> => {
  const body = rows.map((row) => row.map(cell));
  const all = [headers, ...body];

  const widths = headers.map((_, index) =>
    Math.max(3, ...all.map((line) => (line[index] ?? '').length)),
  );

  const line = (values: ReadonlyArray<string>): string =>
    `| ${values.map((value, index) => value.padEnd(widths[index] ?? 0)).join(' | ')} |`;

  return [
    line(headers),
    `| ${widths.map((width) => '-'.repeat(width)).join(' | ')} |`,
    ...body.map(line),
  ];
};

const fieldRows = (
  fields: Readonly<Record<string, FieldSpec>>,
): ReadonlyArray<ReadonlyArray<string>> =>
  Object.entries(fields).map(([name, spec]) => [
    `\`${name}\``,
    spec.type,
    yesNo(spec.verbose === true),
    spec.description,
  ]);

/**
 * One command's section: its subcommand table, arguments, flags, and output
 * fields, then every visible subcommand's section in declaration order.
 */
const commandSection = (
  command: Command.Command.Any,
  path: ReadonlyArray<string>,
  heading: '#' | '##',
): ReadonlyArray<string> => {
  const docs = docsOf(command);
  const subcommands = visibleSubcommands(command);
  const meta = commandMetaOf(command);
  const lines: Array<string> = [`${heading} \`${path.join(' ')}\``, ''];

  const description = descriptionOf(command);

  if (description !== '') lines.push(description, '');

  if (subcommands.length > 0) {
    lines.push('### Commands', '');
    lines.push(
      ...table(
        ['Command', 'Description'],
        subcommands.map((subcommand) => [`\`${subcommand.name}\``, descriptionOf(subcommand)]),
      ),
      '',
    );
  }

  if (docs.args !== undefined && docs.args.length > 0) {
    lines.push('### Arguments', '');
    lines.push(
      ...table(
        ['Argument', 'Type', 'Required', 'Description'],
        docs.args.map((arg) => [
          `\`${arg.name}${arg.variadic ? '...' : ''}\``,
          arg.type,
          yesNo(arg.required),
          textOf(arg.description),
        ]),
      ),
      '',
    );
  }

  if (docs.flags.length > 0) {
    lines.push('### Flags', '');
    lines.push(
      ...table(
        ['Flag', 'Type', 'Required', 'Description'],
        docs.flags.map((flag) => [
          [`\`--${flag.name}\``, ...flag.aliases.map((alias) => `\`${alias}\``)].join(', '),
          flag.type,
          yesNo(flag.required),
          textOf(flag.description),
        ]),
      ),
      '',
    );
  }

  if (meta !== undefined && Object.keys(meta.output).length > 0) {
    lines.push('### Output fields', '');
    lines.push(
      ...table(['Field', 'Type', 'Verbose only', 'Description'], fieldRows(meta.output)),
      '',
    );
  }

  for (const subcommand of subcommands) {
    lines.push(...commandSection(subcommand, [...path, subcommand.name], '##'));
  }

  return lines;
};

/**
 * One generated `CLI.md`: the command first, then every command under it.
 * Pure: the same command tree always renders the same text.
 * @param path - the command path the headings use, e.g. `['mf', 'profiles']`
 * @param command - the real command tree
 * @returns the Markdown document, ending in one newline
 */
const renderReference = (path: ReadonlyArray<string>, command: Command.Command.Any): string => {
  const lines = [
    `<!-- Generated by \`${WRITE_FIX}\` from the command tree. Do not edit by hand. -->`,
    '',
    ...commandSection(command, path, '#'),
  ];

  return `${lines
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trimEnd()}\n`;
};

/**
 * The generated `CLI.md` for one domain.
 * @param id - the domain id, e.g. `profiles`
 * @param command - the domain's real command tree
 * @returns the Markdown document, ending in one newline
 */
export const renderDomainReference = (id: DomainId, command: Command.Command.Any): string =>
  renderReference(['mf', id], command);

/**
 * Every generated file: one per domain in registry order, then the core
 * commands when given.
 * @param commands - each domain's command tree
 * @param core - the `mf` tree that holds the core commands
 * @returns one reference per domain at `packages/mf-<id>/CLI.md`, and the core one at `apps/cli/CLI.md`
 */
export const referencesOf = (
  commands: DomainCommands,
  core?: Command.Command.Any,
): ReadonlyArray<Reference> => [
  ...DOMAINS.map((domain) => ({
    path: `packages/mf-${domain.id}/CLI.md`,
    content: renderDomainReference(domain.id, commands[domain.id]),
  })),
  ...(core === undefined
    ? []
    : [{ path: 'apps/cli/CLI.md', content: renderReference(['mf'], core) }]),
];

const usage = (message: string): RunResult => ({
  exitCode: 2,
  stdout: '',
  stderr: `error: ${message}\nfix: ${CHECK_FIX}\n`,
});

/** Parsed arguments. `error` is set when the arguments are a usage error. */
interface Parsed {
  readonly check: boolean;
  readonly root: string | undefined;
  readonly error: string | undefined;
}

const parseArgs = (argv: ReadonlyArray<string>): Parsed => {
  let check = false;
  let root: string | undefined;

  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];

    if (arg === '--check') {
      check = true;
    } else if (arg === '--root') {
      const value = argv[index + 1];

      if (value === undefined || value === '' || value.startsWith('--')) {
        return { check, root, error: '--root needs a directory' };
      }

      root = value;
      index++;
    } else {
      return { check, root, error: `unknown argument: ${arg ?? ''}` };
    }
  }

  return { check, root, error: undefined };
};

/** The file's text, or undefined when it cannot be read (missing counts as stale). */
const readOrUndefined = (fs: FileSystem.FileSystem, file: string) =>
  fs.readFileString(file).pipe(
    Effect.map((text): string | undefined => text),
    Effect.orElseSucceed((): string | undefined => undefined),
  );

/**
 * Writes every generated `CLI.md`, or with `--check` reports each one that is
 * missing or differs from the command tree.
 * @param argv - the arguments after the script name: `[--check] [--root <dir>]`
 * @param options - the default repo root, each domain's command tree, and the core `mf` tree
 * @returns the exit code (0 ok, 1 stale or unwritable, 2 usage) and both streams
 */
export const run = Effect.fn(function* (
  argv: ReadonlyArray<string>,
  options: {
    readonly root: string;
    readonly commands: DomainCommands;
    readonly core?: Command.Command.Any | undefined;
  },
): Effect.fn.Return<RunResult, never, FileSystem.FileSystem | Path.Path> {
  const parsed = parseArgs(argv);

  if (parsed.error !== undefined) return usage(parsed.error);

  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.resolve(parsed.root ?? options.root);
  const references = referencesOf(options.commands, options.core);

  if (!parsed.check) {
    const failed = yield* Effect.forEach(references, (reference) =>
      fs.writeFileString(path.join(root, reference.path), reference.content).pipe(
        Effect.as<string | undefined>(undefined),
        Effect.catch(() => Effect.succeed<string | undefined>(reference.path)),
      ),
    );

    const unwritten = failed.filter((item): item is string => item !== undefined);

    if (unwritten.length > 0) {
      return {
        exitCode: 1,
        stdout: '',
        stderr: `${unwritten.map((file) => `error: cannot write ${file}\n`).join('')}fix: ${WRITE_FIX}\n`,
      };
    }

    return {
      exitCode: 0,
      stdout: `cli-reference files=${references.length} written\n`,
      stderr: '',
    };
  }

  const checked = yield* Effect.forEach(references, (reference) =>
    readOrUndefined(fs, path.join(root, reference.path)).pipe(
      Effect.map((current) => (current === reference.content ? undefined : reference.path)),
    ),
  );

  const stale = checked.filter((item): item is string => item !== undefined);

  if (stale.length > 0) {
    return {
      exitCode: 1,
      stdout: '',
      stderr: `${stale.map((file) => `stale: ${file}\n`).join('')}error: ${stale.length} CLI.md file(s) stale\nfix: ${WRITE_FIX}\n`,
    };
  }

  return {
    exitCode: 0,
    stdout: `cli-reference files=${references.length} stale=0\n`,
    stderr: '',
  };
});
