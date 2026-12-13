import { Console, Effect, Option } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';
import {
  checkFailed,
  defineCommand,
  defineOutput,
  matchesGlob,
  respond,
  sectionOf,
  usage,
} from '@montflow/cli';
import { optionalBoolean, optionalString } from '@montflow/version/cli';
import { Skill } from '../../modules/index.js';
import * as Doctor from '../doctor/index.js';
import * as Sync from '../sync/index.js';
import * as Engines from './engines.apps.module.js';
import * as Rows from './rows.apps.module.js';

const PROGRAM = 'mf skills';

const firstGiven = (...values: ReadonlyArray<string | undefined>): string | undefined =>
  values.find((value) => value !== undefined && value !== '');

/** A shell word: bare when it is safe, single-quoted otherwise. */
const word = (value: string): string =>
  /^[\w./@:,+-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;

/** `command`, plus `--dir <dir>` when the caller named one. */
const withDir = (command: string, dir: Option.Option<string>): string =>
  Option.match(dir, {
    onNone: () => command,
    onSome: (value) => `${command} --dir ${word(value)}`,
  });

const dirFlag = optionalString(
  'dir',
  'Workspace root containing .agents/skills. Defaults to the working directory.',
);

const sourceFlag = optionalString(
  'source',
  'Checkout to copy skills from. Defaults to the checkout this package runs from.',
);

const fromFlag = optionalString('from', 'Alias for --source.');

const nameFlag = optionalString(
  'name',
  'Keep names matching a glob: * any run of characters, ? one character.',
);

const namesOnlyFlag = optionalBoolean('names-only', 'Print only each name. Same as --fields name.');

/** Doctor states `--status` keeps: the drift a check reports, as the store sees it. */
const DOCTOR_STATUSES = ['ok', 'stale', 'missing'] as const;

/** A repair run reports an up-to-date skill as `present`; it is `ok` for `--status`. */
const doctorStateOf = (status: string): string => (status === 'present' ? 'ok' : status);

/** The `--names-only` conflict, shared by every list-style command. */
const namesOnlyClash = usage(
  '--names-only and --fields cannot be combined',
  'drop one of --names-only or --fields',
);

const targetFlag = optionalString(
  'target',
  'Workspace root to write .agents/skills into. Defaults to the working directory.',
);

const targetAliasFlag = optionalString('dir', 'Alias for --target.');

const nameArg = Argument.String('name').pipe(
  Argument.withDescription('Skill name (the directory slug).'),
);

const csv = (value: string | undefined): ReadonlyArray<string> =>
  value === undefined || value === ''
    ? []
    : value
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part !== '');

const editFlags = {
  dir: dirFlag,
  description: optionalString('description', 'One or two sentences saying when to use the skill.'),
  body: optionalString('body', 'Markdown body.'),
  author: optionalString('author', 'Maintainer name. Defaults to montflow.'),
  version: optionalString('version', 'SemVer version. Defaults to 1.0.0.'),
  license: optionalString('license', 'License name. Defaults to MIT.'),
  groups: optionalString('groups', 'Comma-separated group tags.'),
  dependencies: optionalString('dependencies', 'Comma-separated skill names to load first.'),
};

/** `show` prints a raw SKILL.md, not records, so it declares no fields. */
const SHOW_OUTPUT = defineOutput({});

const scope = (dir: Option.Option<string>): Engines.StoreScope => ({
  cwd: process.cwd(),
  dir: Option.getOrUndefined(dir),
});

export const makeCommand = () => {
  const doctorCommand = defineCommand(
    'doctor',
    {
      description:
        'Install or verify the packaged skill-authoring skills, and remove unedited synced skills config.json deselects. One record per skill; exits 1 when any is not usable.',
      output: Rows.DOCTOR_OUTPUT,
      config: {
        check: optionalBoolean('check', 'Report only; never write.'),
        status: optionalString(
          'status',
          'Keep only shipped skills in this state: ok, stale, or missing.',
        ),
        name: nameFlag,
        namesOnly: namesOnlyFlag,
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        const root = Option.getOrUndefined(input.dir) ?? process.cwd();
        const wanted = Option.getOrUndefined(input.status);

        if (input.namesOnly && input.output.fields !== undefined) {
          return yield* Effect.fail(namesOnlyClash);
        }

        if (wanted !== undefined && !DOCTOR_STATUSES.some((status) => status === wanted)) {
          return yield* Effect.fail(
            usage(
              `unknown status: ${wanted}`,
              `${PROGRAM} doctor --status ${DOCTOR_STATUSES.join('|')}`,
            ),
          );
        }

        const result = yield* Doctor.runDoctor(root, {
          check: input.check,
          invocation: `${PROGRAM} doctor`,
        });

        const pattern = Option.getOrUndefined(input.name);

        const kept = {
          ...result,
          skills: result.skills.filter(
            (skill) =>
              (pattern === undefined || matchesGlob(pattern, skill.name)) &&
              (wanted === undefined || doctorStateOf(skill.status) === wanted),
          ),
        };

        const output = input.namesOnly ? { ...input.output, fields: ['name'] } : input.output;

        yield* respond(Rows.DOCTOR_OUTPUT, Rows.doctorRows(kept), output);

        if (result.healthy) return;

        const unhealthy = result.skills.filter(
          (skill) => !['ok', 'present', 'installed', 'repaired', 'removed'].includes(skill.status),
        );

        const blockedFix = result.skills.find((skill) => skill.failure?.fix !== undefined)?.failure
          ?.fix;

        return yield* Effect.fail(
          checkFailed(
            unhealthy.length === 0
              ? 'skills are not usable'
              : `skills are not usable: ${unhealthy.map((skill) => `${skill.name} ${skill.status}`).join(', ')}`,
            blockedFix ?? withDir(`${PROGRAM} doctor`, input.dir),
          ),
        );
      }),
  );

  const listCommand = defineCommand(
    'list',
    {
      description: 'List stored skills: one record per skill.',
      output: Rows.LIST_OUTPUT,
      config: {
        dir: dirFlag,
        status: optionalString(
          'status',
          'Keep only skills whose file verifies (valid) or fails verification (invalid).',
        ),
        name: nameFlag,
        namesOnly: namesOnlyFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        if (input.namesOnly && input.output.fields !== undefined) {
          return yield* Effect.fail(namesOnlyClash);
        }

        const status = yield* Engines.resolveListStatus(Option.getOrUndefined(input.status)).pipe(
          Effect.mapError((message) =>
            usage(message, withDir(`${PROGRAM} list --status valid`, input.dir)),
          ),
        );

        const skills = yield* Engines.list(scope(input.dir), { status });

        const pattern = Option.getOrUndefined(input.name);

        const kept = skills.filter(
          (skill) => pattern === undefined || matchesGlob(pattern, skill.id),
        );

        const output = input.namesOnly ? { ...input.output, fields: ['name'] } : input.output;

        yield* respond(Rows.LIST_OUTPUT, Rows.listRows(kept), output);
      }),
  );

  const showCommand = defineCommand(
    'show',
    {
      description:
        'Print a skill raw SKILL.md, or with --section only that heading section. Output: raw Markdown, no record fields; ignores --json, --fields, and --count.',
      output: SHOW_OUTPUT,
      config: {
        dir: dirFlag,
        name: nameArg,
        section: optionalString('section', 'Print only the section under this heading text.'),
      },
    },
    (input) =>
      Engines.load(scope(input.dir), input.name).pipe(
        Effect.mapError((message) => checkFailed(message, withDir(`${PROGRAM} list`, input.dir))),
        Effect.flatMap((raw) =>
          Option.match(input.section, {
            onNone: () => Console.log(raw),
            onSome: (heading) => {
              const text = sectionOf(raw, heading);

              return text === undefined
                ? Effect.fail(
                    checkFailed(
                      `no section "${heading}" in ${input.name}`,
                      withDir(`${PROGRAM} show ${word(input.name)}`, input.dir),
                    ),
                  )
                : Console.log(text);
            },
          }),
        ),
      ),
  );

  const verifyCommand = defineCommand(
    'verify',
    {
      description:
        'Mechanically verify skill files: one record per finding. Exits 1 when any skill fails.',
      output: Rows.VERIFY_OUTPUT,
      config: {
        dir: dirFlag,
        name: Argument.String('name').pipe(
          Argument.withDescription('Skill name; omit to verify every skill.'),
          Argument.optional,
        ),
      },
    },
    (input) =>
      Effect.gen(function* () {
        const report = yield* Engines.verify(
          scope(input.dir),
          Option.getOrUndefined(input.name),
        ).pipe(
          Effect.mapError((message) => checkFailed(message, withDir(`${PROGRAM} list`, input.dir))),
        );

        yield* respond(Rows.VERIFY_OUTPUT, Rows.verifyRows(report), input.output);

        if (report.valid) return;

        const failing = report.entries.filter((entry) => !entry.result.valid);
        const first = failing[0]?.name ?? '';

        return yield* Effect.fail(
          checkFailed(
            `${failing.length} of ${report.entries.length} skills failed verification (${report.issueCount} issues): ${failing.map((entry) => entry.name).join(', ')}`,
            withDir(`${PROGRAM} verify ${word(first)}`, input.dir),
          ),
        );
      }),
  );

  const createCommand = defineCommand(
    'create',
    {
      description: 'Create a skill file from flags.',
      output: Rows.MUTATION_OUTPUT,
      config: {
        ...editFlags,
        name: nameArg,
        description: Flag.String('description').pipe(
          Flag.withDescription('One or two sentences saying when to use the skill.'),
        ),
      },
    },
    (input) =>
      Engines.create(scope(input.dir), {
        name: input.name,
        description: input.description,
        body: Option.getOrUndefined(input.body) ?? '',
        author: Option.getOrUndefined(input.author),
        version: Option.getOrUndefined(input.version),
        license: Option.getOrUndefined(input.license),
        groups: csv(Option.getOrUndefined(input.groups)),
        dependencies: csv(Option.getOrUndefined(input.dependencies)),
      }).pipe(
        Effect.mapError((message) =>
          checkFailed(
            message,
            Skill.isValidName(input.name)
              ? `${PROGRAM} create --help`
              : withDir(
                  `${PROGRAM} create ${word(Skill.slugify(input.name))} --description ${word(input.description)}`,
                  input.dir,
                ),
          ),
        ),
        Effect.flatMap((skill) =>
          respond(Rows.MUTATION_OUTPUT, [Rows.createdRow(skill)], input.output),
        ),
      ),
  );

  const modifyCommand = defineCommand(
    'modify',
    {
      description: 'Update a skill file in place.',
      output: Rows.MUTATION_OUTPUT,
      config: { ...editFlags, name: nameArg },
    },
    (input) =>
      Engines.modify(scope(input.dir), {
        name: input.name,
        description: Option.getOrUndefined(input.description),
        body: Option.getOrUndefined(input.body),
        author: Option.getOrUndefined(input.author),
        version: Option.getOrUndefined(input.version),
        license: Option.getOrUndefined(input.license),
        groups: Option.match(input.groups, {
          onNone: () => undefined,
          onSome: (value) => csv(value),
        }),
        dependencies: Option.match(input.dependencies, {
          onNone: () => undefined,
          onSome: (value) => csv(value),
        }),
      }).pipe(
        Effect.mapError((message) =>
          checkFailed(
            message,
            message.startsWith('Unknown skill')
              ? withDir(`${PROGRAM} list`, input.dir)
              : `${PROGRAM} modify --help`,
          ),
        ),
        Effect.flatMap((skill) =>
          respond(Rows.MUTATION_OUTPUT, [Rows.savedRow(skill)], input.output),
        ),
      ),
  );

  const deleteCommand = defineCommand(
    'delete',
    {
      description: 'Delete a skill directory.',
      output: Rows.MUTATION_OUTPUT,
      config: { dir: dirFlag, name: nameArg },
    },
    (input) =>
      Engines.remove(scope(input.dir), input.name).pipe(
        Effect.mapError((message) => checkFailed(message, withDir(`${PROGRAM} list`, input.dir))),
        Effect.flatMap(() =>
          respond(Rows.MUTATION_OUTPUT, [Rows.deletedRow(input.name)], input.output),
        ),
      ),
  );

  const syncCommand = defineCommand(
    'sync',
    {
      description:
        'Copy the checkout public skills config.json selects into a workspace .agents/skills store and record them in lock.json: one record per skill. With --check, exits 1 when the target is behind.',
      output: Rows.SYNC_OUTPUT,
      config: {
        source: sourceFlag,
        target: targetFlag,
        check: optionalBoolean(
          'check',
          'Report only; never write. Non-zero when the target is behind.',
        ),
        from: fromFlag,
        dir: targetAliasFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        const source = firstGiven(
          Option.getOrUndefined(input.source),
          Option.getOrUndefined(input.from),
        );

        const target = firstGiven(
          Option.getOrUndefined(input.target),
          Option.getOrUndefined(input.dir),
        );

        /** The write run for the same source and target. */
        const apply = [
          `${PROGRAM} sync`,
          ...(source === undefined ? [] : [`--source ${word(source)}`]),
          ...(target === undefined ? [] : [`--target ${word(target)}`]),
        ].join(' ');

        const result = yield* Sync.runSync({
          from: source,
          dir: target ?? process.cwd(),
          check: input.check,
          cwd: process.cwd(),
          invocation: `${PROGRAM} sync`,
        }).pipe(
          Effect.mapError((message) =>
            checkFailed(
              message,
              message.includes('--source <checkout>')
                ? `${PROGRAM} sync --source <checkout>`
                : apply,
            ),
          ),
        );

        yield* respond(Rows.SYNC_OUTPUT, Rows.syncRows(result), input.output);

        for (const warning of result.warnings) yield* Console.error(`warning: ${warning}`);

        if (result.check && result.drifted) {
          const count = result.changed.length;

          return yield* Effect.fail(
            checkFailed(
              `drift: ${count} skill${count === 1 ? '' : 's'} would change: ${result.changed.join(', ')}`,
              apply,
            ),
          );
        }
      }),
  );

  return Command.make('skills').pipe(
    Command.withDescription('Inspect, verify, and manage workspace skills in .agents/skills.'),
    Command.withSubcommands([
      doctorCommand,
      listCommand,
      showCommand,
      verifyCommand,
      createCommand,
      modifyCommand,
      deleteCommand,
      syncCommand,
    ]),
  );
};
