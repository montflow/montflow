import {
  checkFailed,
  defineCommand,
  defineOutput,
  matchesGlob,
  respond,
  sectionOf,
  usage,
} from '@montflow/cli';
import { Effect, Option } from 'effect';
import { Argument, Command } from 'effect/cli';
import { optionalBoolean, optionalString } from '@montflow/version/cli';
import { Stdio } from 'effect/Stdio';
import * as Frontmatter from '../../modules/frontmatter/index.js';
import type * as Git from '../../modules/git/index.js';
import * as Doctor from '../doctor/index.js';
import * as Engines from './engines.apps.module.js';
import * as Outputs from './outputs.apps.module.js';
import * as UpdateWizard from './update-wizard/index.js';

const INVOCATION = 'mf references';

const isInteractiveCli = (): boolean => process.stdin.isTTY ?? false;

const dirFlag = optionalString('dir', 'Workspace root. Defaults to the working directory.');

const nameFlag = optionalString(
  'name',
  'Keep slugs matching a glob: * any run of characters, ? one character.',
);

const namesOnlyFlag = optionalBoolean('names-only', 'Print only each slug. Same as --fields slug.');

/** Keeps the status rows whose slug matches the glob, with the refusal recomputed. */
const withGlob = (report: Git.StatusReport, glob: string): Git.StatusReport => {
  const rows = report.rows.filter((row) => matchesGlob(glob, row.slug));

  return { ...report, rows, refused: rows.some((row) => row.refused) };
};

/** `show` prints file bytes, not records: it declares no output fields. */
const RAW_OUTPUT = defineOutput({});

const scope = (dir: Option.Option<string>): Engines.StoreScope => ({
  cwd: process.cwd(),
  dir: Option.getOrUndefined(dir),
});

/** One shell word, single-quoted when it holds spaces or quotes. */
const quoted = (word: string): string =>
  /^[^\s"']+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;

/**
 * One exact `mf references` command line, keeping the caller's `--dir`.
 * @param dir - the `--dir` the caller passed, if any
 * @param words - the verb and its arguments
 * @returns the command line
 */
const commandLine = (dir: Option.Option<string>, ...words: ReadonlyArray<string>): string =>
  [
    INVOCATION,
    ...words.filter((word) => word !== ''),
    ...Option.match(dir, { onNone: () => [], onSome: (value) => ['--dir', quoted(value)] }),
  ].join(' ');

/**
 * The fix for an engine message: the command the message names after
 * `run '…'`, or `fallback`.
 * @param message - the engine's refusal or failure text
 * @param dir - the `--dir` the caller passed, if any
 * @param fallback - verb and arguments to suggest when the message names none
 * @returns the exact next command
 */
const fixFor = (
  message: string,
  dir: Option.Option<string>,
  fallback: ReadonlyArray<string>,
): string => {
  const named = /run '([^']+)'/.exec(message)?.[1];

  if (named?.startsWith(`${INVOCATION} `) === true) {
    return commandLine(dir, ...named.slice(INVOCATION.length + 1).split(' '));
  }

  return commandLine(dir, ...fallback);
};

/** Maps an engine's displayable failure to a `checkFailed` with its fix. */
const engineFailure =
  (dir: Option.Option<string>, fallback: ReadonlyArray<string>) =>
  <A, R>(self: Effect.Effect<A, string, R>) =>
    self.pipe(Effect.mapError((message) => checkFailed(message, fixFor(message, dir, fallback))));

/** Writes raw text to stdout, byte for byte. */
const writeRaw = (text: string): Effect.Effect<void> =>
  Effect.sync(() => {
    process.stdout.write(text);
  });

/**
 * One heading section of an entry's REFERENCE.md, frontmatter excluded, so a
 * `#` inside the YAML block never matches. A missing heading is a check failure.
 * @param dir - the `--dir` the caller passed, if any
 * @param name - entry slug
 * @param heading - heading text to print
 * @returns the section followed by a newline
 */
const runSection = (dir: Option.Option<string>, name: string, heading: string) =>
  Effect.gen(function* () {
    const text = yield* Engines.show(scope(dir), name, INVOCATION).pipe(
      engineFailure(dir, ['list']),
    );

    const body = Frontmatter.parseMarkdown(text)?.body ?? text;
    const section = sectionOf(body, heading);

    if (section === undefined) {
      return yield* Effect.fail(
        checkFailed(`no section "${heading}" in ${name}`, commandLine(dir, 'show', name)),
      );
    }

    yield* writeRaw(`${section}\n`);
  });

export const makeCommand = () => {
  const doctorCommand = defineCommand(
    'doctor',
    {
      description:
        'Verify the workspace scaffolding, registry, and packaged skills; repair what it can. One record per check, then one per artifact, user artifacts last.',
      output: Outputs.DOCTOR_OUTPUT,
      config: {
        check: optionalBoolean('check', 'Report only; write nothing. Non-zero when unhealthy.'),
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        const root = yield* Engines.rootOf(scope(input.dir));

        const result = yield* Engines.doctor(root, {
          check: input.check,
          invocation: INVOCATION,
        }).pipe(engineFailure(input.dir, ['doctor']));

        yield* respond(Outputs.DOCTOR_OUTPUT, Outputs.doctorRows(result), input.output);

        if (!result.healthy) {
          const gate = Doctor.doctorGateMessage(result, INVOCATION).split('\n')[0] ?? '';

          return yield* Effect.fail(checkFailed(gate, commandLine(input.dir, 'doctor')));
        }
      }),
  );

  const listCommand = defineCommand(
    'list',
    {
      description: 'List every reference with its clone presence and purpose.',
      output: Outputs.LIST_OUTPUT,
      config: {
        status: optionalString('status', 'Only installed or missing clones: installed|missing.'),
        glob: nameFlag,
        namesOnly: namesOnlyFlag,
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        if (input.namesOnly && input.output.fields !== undefined) {
          return yield* Effect.fail(
            usage(
              '--names-only and --fields cannot be combined',
              commandLine(input.dir, 'list', '--names-only'),
            ),
          );
        }

        const rows = yield* Engines.list(scope(input.dir), {
          status: Option.getOrUndefined(input.status),
          name: Option.getOrUndefined(input.glob),
          invocation: INVOCATION,
        }).pipe(engineFailure(input.dir, ['list']));

        const output = input.namesOnly ? { ...input.output, fields: ['slug'] } : input.output;

        yield* respond(Outputs.LIST_OUTPUT, Outputs.listRows(rows), output);
      }),
  );

  const showCommand = defineCommand(
    'show',
    {
      description:
        'Print one entry’s REFERENCE.md bytes. With --section, print one heading section of it. Raw Markdown, not records: no output fields; ignores --json, --fields, and --count.',
      output: RAW_OUTPUT,
      config: {
        name: Argument.String('name').pipe(
          Argument.withDescription('Reference slug (the entry directory name).'),
        ),
        section: optionalString('section', 'Print only the section under this heading text.'),
        dir: dirFlag,
      },
    },
    (input) =>
      Option.match(input.section, {
        onNone: () =>
          Engines.show(scope(input.dir), input.name, INVOCATION).pipe(
            engineFailure(input.dir, ['list']),
            Effect.flatMap((text) => writeRaw(text)),
          ),
        onSome: (heading) => runSection(input.dir, input.name, heading),
      }),
  );

  const verifyCommand = defineCommand(
    'verify',
    {
      description:
        'Verify committed store bytes, optionally with local clone state. Non-zero on any issue.',
      output: Outputs.VERIFY_OUTPUT,
      config: {
        name: Argument.String('name').pipe(
          Argument.withDescription('Reference slug. Omit to verify the whole store.'),
          Argument.optional,
        ),
        all: optionalBoolean('all', 'Verify every entry in the store.'),
        clones: optionalBoolean('clones', 'Also check local clones (CI-safe; never the network).'),
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        const name = Option.getOrUndefined(input.name);

        const report = yield* Engines.verify(scope(input.dir), {
          name,
          all: input.all,
          clones: input.clones,
          invocation: INVOCATION,
        }).pipe(engineFailure(input.dir, ['list']));

        yield* respond(Outputs.VERIFY_OUTPUT, Outputs.verifyRows(report), input.output);

        if (report.issueCount > 0) {
          const rerun = [
            'verify',
            ...(name === undefined ? [] : [name]),
            ...(input.clones ? ['--clones'] : []),
          ];

          return yield* Effect.fail(
            checkFailed(
              `verify found ${report.issueCount} issue${report.issueCount === 1 ? '' : 's'}`,
              commandLine(input.dir, ...rerun),
            ),
          );
        }
      }),
  );

  const addCommand = defineCommand(
    'add',
    {
      description: 'Register and clone one https URL. A registered URL routes to update.',
      output: Outputs.ADD_OUTPUT,
      config: {
        url: Argument.String('url').pipe(
          Argument.withDescription('https repository URL to clone.'),
        ),
        name: optionalString('name', 'Slug to register as. Defaults to the URL’s final segment.'),
        ref: optionalString('ref', 'Branch, tag, or commit pin.'),
        purpose: optionalString('purpose', 'One sentence explaining why the reference exists.'),
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        const result = yield* Engines.add(scope(input.dir), input.url, {
          name: Option.getOrUndefined(input.name),
          ref: Option.getOrUndefined(input.ref),
          purpose: Option.getOrUndefined(input.purpose),
          invocation: INVOCATION,
        }).pipe(engineFailure(input.dir, ['add', '--help']));

        if (Engines.isFailure(result)) {
          return yield* Effect.fail(
            checkFailed(result.message, fixFor(result.message, input.dir, ['add', '--help'])),
          );
        }

        if (result.kind === 'routed' && Engines.isFailure(result.update)) {
          const message = `${result.notice}; ${result.update.message}`;

          return yield* Effect.fail(
            checkFailed(message, fixFor(message, input.dir, ['status', result.slug])),
          );
        }

        yield* respond(Outputs.ADD_OUTPUT, [Outputs.addRow(result)], input.output);
      }),
  );

  const updateCommand = defineCommand(
    'update',
    {
      description:
        'Refresh one entry, or --all, by name or URL; pin a ref with --ref, follow latest with --latest, or prompt with --wizard.',
      output: Outputs.UPDATE_OUTPUT,
      config: {
        target: Argument.String('target').pipe(
          Argument.withDescription('Reference slug or https URL. Omit when using --all.'),
          Argument.optional,
        ),
        all: optionalBoolean('all', 'Update every entry, sequentially in slug order.'),
        force: optionalBoolean('force', 'Discard local changes in a proven clone.'),
        ref: optionalString('ref', 'Pin <commit|tag|branch>, write it, then refresh.'),
        latest: optionalBoolean('latest', 'Remove the ref pin and follow the tracked branch.'),
        wizard: optionalBoolean('wizard', 'Prompt interactively for the update target.'),
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        const target = Option.getOrUndefined(input.target);
        const ref = Option.getOrUndefined(input.ref);
        const stdio = yield* Stdio;

        if (input.all && target !== undefined) {
          return yield* Effect.fail(
            usage(
              'pass either <name|url> or --all, not both',
              commandLine(input.dir, 'update', target),
            ),
          );
        }

        if (!input.all && target === undefined) {
          return yield* Effect.fail(
            usage(
              `${INVOCATION} update <name|url> (or ${INVOCATION} update --all)`,
              commandLine(input.dir, 'update', '--all'),
            ),
          );
        }

        const targetFlags = [ref, input.latest, input.wizard].filter(Boolean).length;

        if (targetFlags > 1) {
          return yield* Effect.fail(
            usage(
              '--ref, --latest, and --wizard are mutually exclusive; pass one target',
              commandLine(input.dir, 'update', '--help'),
            ),
          );
        }

        if (input.wizard && input.all) {
          return yield* Effect.fail(
            usage(
              '--wizard prompts for one entry; pass <name>, not --all',
              commandLine(input.dir, 'update', '--all'),
            ),
          );
        }

        if (input.all) {
          const report = yield* Engines.updateAll(scope(input.dir), {
            force: input.force,
            ref,
            latest: input.latest,
            invocation: INVOCATION,
          }).pipe(engineFailure(input.dir, ['doctor']));

          yield* respond(Outputs.UPDATE_OUTPUT, Outputs.updateAllRows(report), input.output);

          if (report.failed) {
            const failed = report.entries.filter((entry) => Engines.isFailure(entry.result));
            const first = failed[0];

            return yield* Effect.fail(
              checkFailed(
                `update failed for ${failed.map((entry) => entry.slug).join(', ')}`,
                fixFor(first?.result.message ?? '', input.dir, ['status', first?.slug ?? '']),
              ),
            );
          }

          return;
        }

        if (target === undefined) return;

        const result =
          input.wizard || (ref === undefined && !input.latest && isInteractiveCli())
            ? yield* Engines.updateWizard(scope(input.dir), target, {
                force: input.force,
                invocation: INVOCATION,
                readLine: (prompt) => UpdateWizard.readStdinLine(stdio, prompt),
              }).pipe(engineFailure(input.dir, ['update', target]))
            : yield* Engines.update(scope(input.dir), target, {
                force: input.force,
                ref,
                latest: input.latest,
                invocation: INVOCATION,
              }).pipe(engineFailure(input.dir, ['update', target]));

        if (Engines.isFailure(result)) {
          return yield* Effect.fail(
            checkFailed(result.message, fixFor(result.message, input.dir, ['status', target])),
          );
        }

        yield* respond(Outputs.UPDATE_OUTPUT, [Outputs.updateRow(result, target)], input.output);
      }),
  );

  const syncCommand = defineCommand(
    'sync',
    {
      description: 'Materialize missing clones or repair local checkouts. Never writes the store.',
      output: Outputs.SYNC_OUTPUT,
      config: {
        name: Argument.String('name').pipe(
          Argument.withDescription('Reference slug. Omit when using --all.'),
          Argument.optional,
        ),
        all: optionalBoolean('all', 'Materialize or repair every entry.'),
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        const result = yield* Engines.sync(scope(input.dir), {
          name: Option.getOrUndefined(input.name),
          all: input.all,
          invocation: INVOCATION,
        }).pipe(engineFailure(input.dir, ['sync', '--all']));

        if ('kind' in result) {
          return yield* Effect.fail(
            checkFailed(result.message, fixFor(result.message, input.dir, ['sync', '--help'])),
          );
        }

        yield* respond(Outputs.SYNC_OUTPUT, Outputs.syncRows(result), input.output);

        if (result.failed) {
          const failed = result.entries.filter((entry) => entry.kind === 'failed');
          const first = failed[0];

          return yield* Effect.fail(
            checkFailed(
              `sync failed for ${failed.map((entry) => entry.slug).join(', ')}`,
              fixFor(first?.message ?? '', input.dir, ['status', first?.slug ?? '']),
            ),
          );
        }
      }),
  );

  const statusCommand = defineCommand(
    'status',
    {
      description: 'Report local clone state for one entry or every entry. Reports never gate.',
      output: Outputs.STATUS_OUTPUT,
      config: {
        name: Argument.String('name').pipe(
          Argument.withDescription('Reference slug. Omit to report every entry.'),
          Argument.optional,
        ),
        fetch: optionalBoolean(
          'fetch',
          'Fetch origin first to report behind/ahead and moved tags.',
        ),
        glob: nameFlag,
        namesOnly: namesOnlyFlag,
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        const name = Option.getOrUndefined(input.name);
        const glob = Option.getOrUndefined(input.glob);

        if (input.namesOnly && input.output.fields !== undefined) {
          return yield* Effect.fail(
            usage(
              '--names-only and --fields cannot be combined',
              commandLine(input.dir, 'status', '--names-only'),
            ),
          );
        }

        if (name !== undefined && glob !== undefined) {
          return yield* Effect.fail(
            usage('pass either <name> or --name, not both', commandLine(input.dir, 'status', name)),
          );
        }

        const fetched = yield* Engines.status(scope(input.dir), {
          name,
          fetch: input.fetch,
          invocation: INVOCATION,
        }).pipe(engineFailure(input.dir, ['list']));

        if ('kind' in fetched) {
          return yield* Effect.fail(
            checkFailed(fetched.message, fixFor(fetched.message, input.dir, ['list'])),
          );
        }

        const result = glob === undefined ? fetched : withGlob(fetched, glob);
        const output = input.namesOnly ? { ...input.output, fields: ['slug'] } : input.output;

        yield* respond(Outputs.STATUS_OUTPUT, Outputs.statusRows(result), output);

        if (result.refused) {
          const refused = result.rows.filter((row) => row.refused);
          const first = refused[0];
          const message = first?.failure?.message ?? first?.message ?? result.summary;

          return yield* Effect.fail(
            checkFailed(
              `status refused for ${refused.map((row) => row.slug).join(', ')}: ${message}`,
              fixFor(message, input.dir, ['verify', first?.slug ?? '', '--clones']),
            ),
          );
        }
      }),
  );

  const removeCommand = defineCommand(
    'remove',
    {
      description: 'Unregister one entry and, unless --keep-clone, its clean clone.',
      output: Outputs.REMOVE_OUTPUT,
      config: {
        name: Argument.String('name').pipe(
          Argument.withDescription('Reference slug to unregister.'),
        ),
        'keep-clone': optionalBoolean(
          'keep-clone',
          'Unregister the entry but keep its clone directory.',
        ),
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        const result = yield* Engines.remove(scope(input.dir), input.name, {
          keepClone: input['keep-clone'],
          invocation: INVOCATION,
        }).pipe(
          Effect.mapError((message) =>
            checkFailed(
              message,
              fixFor(
                message,
                input.dir,
                message.includes('--keep-clone')
                  ? ['remove', input.name, '--keep-clone']
                  : ['list'],
              ),
            ),
          ),
        );

        yield* respond(Outputs.REMOVE_OUTPUT, [Outputs.removeRow(result)], input.output);
      }),
  );

  return Command.make('references').pipe(
    Command.withDescription(
      'Register, materialize, and verify third-party reference clones stored in .agents/@montflow/references.',
    ),
    Command.withSubcommands([
      doctorCommand,
      listCommand,
      showCommand,
      verifyCommand,
      addCommand,
      updateCommand,
      syncCommand,
      statusCommand,
      removeCommand,
    ]),
    Command.provide(Engines.Live),
  );
};
