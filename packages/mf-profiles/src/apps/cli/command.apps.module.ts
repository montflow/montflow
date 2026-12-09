import { Effect, Option } from 'effect';
import { Argument, Command } from 'effect/cli';
import {
  checkFailed,
  defineCommand,
  defineOutput,
  matchesGlob,
  respond,
  usage,
  type CommandFailure,
} from '@montflow/cli';
import { optionalBoolean, optionalString } from '@montflow/version/cli';
import { ProfileStore } from '../../services/index.js';
import * as Engines from './engines.apps.module.js';

const dirFlag = optionalString('dir', 'Workspace root. Defaults to the working directory.');

const nameFlag = optionalString(
  'name',
  'Keep names matching a glob: * any run of characters, ? one character.',
);

const namesOnlyFlag = optionalBoolean('names-only', 'Print only each name. Same as --fields name.');

/** `--names-only` prints the name field alone, so it cannot also take `--fields`. */
const namesOnlyConflict = (
  namesOnly: boolean,
  fields: ReadonlyArray<string> | undefined,
): CommandFailure | undefined =>
  namesOnly && fields !== undefined
    ? usage('--names-only and --fields cannot be combined', 'drop one of --names-only or --fields')
    : undefined;

/** True when no glob is given, or the whole name matches it. */
const nameMatches = (glob: Option.Option<string>, name: string): boolean =>
  Option.match(glob, { onNone: () => true, onSome: (pattern) => matchesGlob(pattern, name) });

const nameArg = Argument.String('name').pipe(
  Argument.withDescription('Profile name (the directory slug).'),
);

const namesArg: Argument.Argument<ReadonlyArray<string>> = Argument.String('name').pipe(
  Argument.variadic,
  Argument.withDescription('Profile names; omit to verify the whole store.'),
);

const scope = (dir: Option.Option<string>): string => Option.getOrUndefined(dir) ?? process.cwd();

const split = (value: string | undefined, separator: string): ReadonlyArray<string> =>
  value === undefined || value === ''
    ? []
    : value
        .split(separator)
        .map((part) => part.trim())
        .filter((part) => part !== '');

const fieldsOf = (config: {
  readonly description: Option.Option<string>;
  readonly model: Option.Option<string>;
  readonly skills: Option.Option<string>;
  readonly instructions: Option.Option<string>;
  readonly checklist: Option.Option<string>;
}): Engines.ProfileFields => ({
  description: Option.getOrUndefined(config.description),
  model: Option.getOrUndefined(config.model),
  skills: split(Option.getOrUndefined(config.skills), ','),
  instructions: Option.getOrUndefined(config.instructions),
  checklist: split(Option.getOrUndefined(config.checklist), ';'),
});

const LIST_OUTPUT = defineOutput({
  name: { type: 'string', description: 'Profile name' },
  description: { type: 'string', description: 'One-line role and job' },
  warnings: { type: 'number', description: 'Warning-severity findings for this profile' },
});

const VERIFY_OUTPUT = defineOutput({
  profile: { type: 'string', description: 'Profile name, or empty for a store-level warning' },
  severity: { type: 'string', description: 'error or warning' },
  field: { type: 'string', description: 'Field the finding is about' },
  message: { type: 'string', description: 'What is wrong' },
});

const DOCTOR_OUTPUT = defineOutput({
  name: { type: 'string', description: 'Packaged profile name' },
  status: {
    type: 'string',
    description: 'present, installed, repaired, missing, stale, mismatched, or blocked',
  },
  detail: { type: 'string', description: 'What differed or what doctor did' },
  source: { type: 'string', description: 'Where the payload came from', verbose: true },
  target: {
    type: 'string',
    description: 'Where the payload lives in the workspace',
    verbose: true,
  },
});

const SAVED_OUTPUT = defineOutput({
  name: { type: 'string', description: 'Profile name' },
  action: { type: 'string', description: 'created, modified, or deleted' },
});

const RAW_OUTPUT = defineOutput({});

/** Maps an engine's displayable failure to a failed check with its next command. */
const failedWith =
  (fix: string) =>
  (message: string): CommandFailure =>
    checkFailed(message, fix);

const makeList = () =>
  defineCommand(
    'list',
    {
      description: 'List stored profile names.',
      output: LIST_OUTPUT,
      config: {
        dir: dirFlag,
        pattern: nameFlag,
        namesOnly: namesOnlyFlag,
        status: optionalString(
          'status',
          'Keep only profiles whose file verifies (valid) or fails verification (invalid).',
        ),
      },
    },
    (input) =>
      Effect.gen(function* () {
        const cwd = scope(input.dir);

        const conflict = namesOnlyConflict(input.namesOnly, input.output.fields);

        if (conflict !== undefined) return yield* Effect.fail(conflict);

        const status = yield* Engines.resolveListStatus(Option.getOrUndefined(input.status)).pipe(
          Effect.mapError((message) => usage(message, 'mf profiles list --status valid')),
        );

        const profiles = (yield* Engines.list(cwd)).filter((profile) =>
          nameMatches(input.pattern, profile.name),
        );

        const shown =
          status === undefined
            ? profiles.map((profile) => ({ profile, warningCount: 0 }))
            : yield* Engines.filterByStatus(cwd, profiles, status);

        return yield* respond(
          LIST_OUTPUT,
          shown.map(({ profile, warningCount }) => ({
            name: profile.name,
            description: profile.description,
            warnings: warningCount,
          })),
          input.namesOnly ? { ...input.output, fields: ['name'] } : input.output,
        );
      }),
  );

/** Prints one heading section of a profile file as raw Markdown, or fails when the heading is absent. */
const runSection = (cwd: string, name: string, heading: string) =>
  Engines.sectionOfProfile(cwd, name, heading).pipe(
    Effect.mapError(failedWith('mf profiles list')),
    Effect.flatMap((text) =>
      text === undefined
        ? Effect.fail(checkFailed(`no section "${heading}" in ${name}`, `mf profiles show ${name}`))
        : Effect.sync(() => {
            process.stdout.write(`${text}\n`);
          }),
    ),
  );

const makeShow = () =>
  defineCommand(
    'show',
    {
      description:
        'Print a profile: description, model, skills, instructions, checklist. With --section, prints one Markdown heading section of the profile file. Raw text: ignores --json, --fields, and --count.',
      output: RAW_OUTPUT,
      config: {
        dir: dirFlag,
        name: nameArg,
        section: optionalString(
          'section',
          'Print only the section under this Markdown heading, e.g. Instructions.',
        ),
      },
    },
    (input) =>
      Option.match(input.section, {
        onNone: () =>
          Engines.show(scope(input.dir), input.name).pipe(
            Effect.mapError(failedWith('mf profiles list')),
            // A profile document, not records: printed raw, so --json, --fields, and --count do not apply.
            Effect.flatMap((profile) =>
              Effect.sync(() => {
                process.stdout.write(`${Engines.profileDocument(profile)}\n`);
              }),
            ),
          ),
        onSome: (heading) => runSection(scope(input.dir), input.name, heading),
      }),
  );

const makeVerify = () =>
  defineCommand(
    'verify',
    {
      description: 'Mechanically verify profile files and declared skills. Non-zero on failure.',
      output: VERIFY_OUTPUT,
      config: {
        dir: dirFlag,
        name: namesArg,
        pattern: nameFlag,
        all: optionalBoolean('all', 'Verify every profile in the store.'),
        strict: optionalBoolean(
          'strict',
          'Treat unresolved skill references as errors instead of warnings.',
        ),
      },
    },
    (input) =>
      Effect.gen(function* () {
        const names = input.all || input.name.length === 0 ? undefined : input.name;

        const verdict = yield* Engines.verifyAll(scope(input.dir), names, {
          strict: input.strict,
        }).pipe(Effect.mapError(failedWith('mf profiles doctor --check')));

        const entries = verdict.entries.filter((entry) => nameMatches(input.pattern, entry.name));

        const rows = [
          ...entries.flatMap((entry) =>
            entry.result.issues.map((found) => ({
              profile: entry.name,
              severity: found.severity ?? 'error',
              field: found.field,
              message: found.message,
            })),
          ),
          ...verdict.warnings.map((message) => ({
            profile: '',
            severity: 'warning',
            field: 'skills',
            message,
          })),
        ];

        yield* respond(VERIFY_OUTPUT, rows, input.output);

        const failed = entries.filter((entry) => !entry.result.valid);
        const first = failed[0];

        if (first !== undefined) {
          return yield* Effect.fail(
            checkFailed(
              `${failed.length} profile${failed.length === 1 ? '' : 's'} failed verification`,
              `mf profiles show ${first.name}`,
            ),
          );
        }
      }),
  );

/** `doctor --status` values. Each groups the per-profile statuses doctor reports. */
const DOCTOR_STATUSES = new Set<string>(['ok', 'stale', 'missing']);

/**
 * The `doctor --status` group a per-profile status belongs to. `blocked` belongs
 * to no group: it shows only when no `--status` is given.
 * @param status - the status doctor reported for one profile
 * @returns the group name, or undefined when the status has none
 */
const statusGroupOf = (status: string): string | undefined => {
  switch (status) {
    case 'present':
    case 'installed':
    case 'repaired':
      return 'ok';
    case 'stale':
    case 'mismatched':
      return 'stale';
    case 'missing':
      return 'missing';
    default:
      return undefined;
  }
};

const makeDoctor = () =>
  defineCommand(
    'doctor',
    {
      description: 'Install or verify the packaged profiles in .agents/@montflow/profiles.',
      output: DOCTOR_OUTPUT,
      config: {
        dir: dirFlag,
        pattern: nameFlag,
        namesOnly: namesOnlyFlag,
        status: optionalString(
          'status',
          'Keep profiles in one state: ok (present, installed, or repaired), stale (stale or mismatched), or missing.',
        ),
        check: optionalBoolean('check', 'Report only; never write.'),
      },
    },
    (input) =>
      Effect.gen(function* () {
        const conflict = namesOnlyConflict(input.namesOnly, input.output.fields);

        if (conflict !== undefined) return yield* Effect.fail(conflict);

        const status = Option.getOrUndefined(input.status);

        if (status !== undefined && !DOCTOR_STATUSES.has(status)) {
          return yield* Effect.fail(
            usage(`unknown status: ${status}`, 'mf profiles doctor --status ok|stale|missing'),
          );
        }

        const result = yield* Engines.doctor(scope(input.dir), input.check);

        yield* respond(
          DOCTOR_OUTPUT,
          result.profiles
            .filter((profile) => nameMatches(input.pattern, profile.name))
            .filter((profile) => status === undefined || statusGroupOf(profile.status) === status)
            .map((profile) => ({
              name: profile.name,
              status: profile.status,
              detail: profile.detail ?? '',
              source: profile.source,
              target: profile.target,
            })),
          input.namesOnly ? { ...input.output, fields: ['name'] } : input.output,
        );

        if (!result.healthy) {
          return yield* Effect.fail(
            checkFailed(`profiles are ${result.status}`, 'mf profiles doctor'),
          );
        }
      }),
  );

const profileFlags = (replace: boolean) => ({
  dir: dirFlag,
  name: nameArg,
  description: optionalString(
    'description',
    replace
      ? 'Replacement one-line role and job. Omit to keep.'
      : 'One-line role and job. Required.',
  ),
  model: optionalString(
    'model',
    replace
      ? 'Replacement preferred model. Omit to keep.'
      : 'Preferred model as provider/model-id.',
  ),
  skills: optionalString(
    'skills',
    replace
      ? 'Replacement comma-separated skill names. Omit to keep.'
      : 'Comma-separated skill names the run loads.',
  ),
  instructions: optionalString(
    'instructions',
    replace ? 'Replacement instructions. Omit to keep.' : 'System-prompt instructions.',
  ),
  checklist: optionalString(
    'checklist',
    replace
      ? 'Replacement checklist items. Omit to keep.'
      : 'Semicolon-separated review checklist items.',
  ),
});

const makeCreate = () =>
  defineCommand(
    'create',
    {
      description: 'Create a profile file.',
      output: SAVED_OUTPUT,
      config: profileFlags(false),
    },
    (input) =>
      Engines.create(scope(input.dir), input.name, fieldsOf(input)).pipe(
        Effect.mapError(failedWith(`mf profiles create ${input.name} --description "<text>"`)),
        Effect.flatMap((profile) =>
          respond(SAVED_OUTPUT, [{ name: profile.name, action: 'created' }], input.output),
        ),
      ),
  );

const makeModify = () =>
  defineCommand(
    'modify',
    {
      description: 'Update a profile file in place.',
      output: SAVED_OUTPUT,
      config: profileFlags(true),
    },
    (input) =>
      Engines.modify(scope(input.dir), input.name, fieldsOf(input)).pipe(
        Effect.mapError(failedWith('mf profiles list')),
        Effect.flatMap((profile) =>
          respond(SAVED_OUTPUT, [{ name: profile.name, action: 'modified' }], input.output),
        ),
      ),
  );

const makeDelete = () =>
  defineCommand(
    'delete',
    {
      description: 'Delete a profile directory.',
      output: SAVED_OUTPUT,
      config: { dir: dirFlag, name: nameArg },
    },
    (input) =>
      Engines.remove(scope(input.dir), input.name).pipe(
        Effect.mapError(failedWith('mf profiles list')),
        Effect.flatMap((profile) =>
          respond(SAVED_OUTPUT, [{ name: profile.name, action: 'deleted' }], input.output),
        ),
      ),
  );

export const makeCommand = () =>
  Command.make('profiles').pipe(
    Command.withDescription(
      'Inspect, verify, and manage agent profiles in .agents/@montflow/profiles.',
    ),
    Command.withSubcommands([
      makeList(),
      makeShow(),
      makeVerify(),
      makeDoctor(),
      makeCreate(),
      makeModify(),
      makeDelete(),
    ]),
    Command.provide(ProfileStore.Default),
  );
