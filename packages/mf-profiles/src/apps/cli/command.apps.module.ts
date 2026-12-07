import { Console, Effect, Option } from 'effect';
import { Argument, Command } from 'effect/cli';
import {
  exitFailed,
  optionalBoolean,
  optionalString,
  reportCommandResult,
} from '@montflow/version/cli';
import { ProfileStore } from '../../services/index.js';
import * as Engines from './engines.apps.module.js';
import * as Renderers from './renderers.apps.module.js';

const dirFlag = optionalString('dir', 'Workspace root. Defaults to the working directory.');

const nameArg = Argument.String('name').pipe(
  Argument.withDescription('Profile name (the directory slug).'),
);

const namesArg: Argument.Argument<ReadonlyArray<string>> = Argument.String('name').pipe(
  Argument.variadic,
  Argument.withDescription('Profile names; omit to verify the whole store.'),
);

const scope = (dir: Option.Option<string>): string => Option.getOrUndefined(dir) ?? process.cwd();

const csv = (value: string | undefined): ReadonlyArray<string> =>
  value === undefined || value === ''
    ? []
    : value
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part !== '');

const checklist = (value: string | undefined): ReadonlyArray<string> =>
  value === undefined || value === ''
    ? []
    : value
        .split(';')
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
  skills: csv(Option.getOrUndefined(config.skills)),
  instructions: Option.getOrUndefined(config.instructions),
  checklist: checklist(Option.getOrUndefined(config.checklist)),
});

export const makeCommand = () => {
  const listCommand = Command.make(
    'list',
    {
      dir: dirFlag,
      status: optionalString(
        'status',
        'Keep only profiles whose file verifies (valid) or fails verification (invalid).',
      ),
    },
    (config) =>
      Effect.gen(function* () {
        const cwd = scope(config.dir);
        const status = yield* Engines.resolveListStatus(Option.getOrUndefined(config.status));
        const profiles = yield* Engines.list(cwd);

        const shown =
          status === undefined
            ? profiles.map((profile) => ({ profile, warningCount: 0 }))
            : yield* Engines.filterByStatus(cwd, profiles, status);

        const text =
          shown.length === 0 && status !== undefined
            ? `No profiles with status '${status}'.`
            : Renderers.list(shown);

        yield* Console.log(text);

        return yield* Effect.void;
      }).pipe(Effect.catch((message) => Console.log(message).pipe(Effect.andThen(exitFailed)))),
  ).pipe(Command.withDescription('List stored profile names.'));

  const showCommand = Command.make('show', { dir: dirFlag, name: nameArg }, (config) =>
    reportCommandResult(Engines.show(scope(config.dir), config.name), Renderers.show),
  ).pipe(
    Command.withDescription(
      'Print a profile: description, model, skills, instructions, checklist.',
    ),
  );

  const verifyCommand = Command.make(
    'verify',
    {
      dir: dirFlag,
      name: namesArg,
      all: optionalBoolean('all', 'Verify every profile in the store.'),
      verbose: optionalBoolean('verbose', 'Show passing profiles. Default is token-lean.'),
      strict: optionalBoolean(
        'strict',
        'Treat unresolved skill references as errors instead of warnings.',
      ),
    },
    (config) =>
      Effect.gen(function* () {
        const names = config.all || config.name.length === 0 ? undefined : config.name;

        const verdict = yield* Engines.verifyAll(scope(config.dir), names, {
          strict: config.strict,
        });

        yield* Console.log(Renderers.renderVerifyAll(verdict, config.verbose));

        if (verdict.entries.some((entry) => !entry.result.valid)) yield* exitFailed;

        return yield* Effect.void;
      }).pipe(Effect.catch((message) => Console.log(message).pipe(Effect.andThen(exitFailed)))),
  ).pipe(
    Command.withDescription(
      'Mechanically verify profile files and declared skills. Non-zero on failure.',
    ),
  );

  const doctorCommand = Command.make(
    'doctor',
    {
      dir: dirFlag,
      check: optionalBoolean('check', 'Report only; never write.'),
    },
    (config) =>
      Effect.gen(function* () {
        const result = yield* Engines.doctor(scope(config.dir), config.check);
        yield* Console.log(Renderers.doctor(result));

        if (!result.healthy) yield* exitFailed;

        return yield* Effect.void;
      }).pipe(Effect.catch((message) => Console.log(message).pipe(Effect.andThen(exitFailed)))),
  ).pipe(
    Command.withDescription(
      'Install or verify the packaged profiles in .agents/@montflow/profiles.',
    ),
  );

  const createCommand = Command.make(
    'create',
    {
      dir: dirFlag,
      name: nameArg,
      description: optionalString('description', 'One-line role and job. Required.'),
      model: optionalString('model', 'Preferred model as provider/model-id.'),
      skills: optionalString('skills', 'Comma-separated skill names the run loads.'),
      instructions: optionalString('instructions', 'System-prompt instructions.'),
      checklist: optionalString('checklist', 'Semicolon-separated review checklist items.'),
    },
    (config) =>
      reportCommandResult(
        Engines.create(scope(config.dir), config.name, fieldsOf(config)),
        Renderers.saved,
      ),
  ).pipe(Command.withDescription('Create a profile file.'));

  const modifyCommand = Command.make(
    'modify',
    {
      dir: dirFlag,
      name: nameArg,
      description: optionalString(
        'description',
        'Replacement one-line role and job. Omit to keep.',
      ),
      model: optionalString('model', 'Replacement preferred model. Omit to keep.'),
      skills: optionalString('skills', 'Replacement comma-separated skill names. Omit to keep.'),
      instructions: optionalString('instructions', 'Replacement instructions. Omit to keep.'),
      checklist: optionalString('checklist', 'Replacement checklist items. Omit to keep.'),
    },
    (config) =>
      reportCommandResult(
        Engines.modify(scope(config.dir), config.name, fieldsOf(config)),
        Renderers.saved,
      ),
  ).pipe(Command.withDescription('Update a profile file in place.'));

  const deleteCommand = Command.make('delete', { dir: dirFlag, name: nameArg }, (config) =>
    reportCommandResult(Engines.remove(scope(config.dir), config.name), (profile) =>
      Renderers.deleted(profile.name),
    ),
  ).pipe(Command.withDescription('Delete a profile directory.'));

  return Command.make('profiles').pipe(
    Command.withDescription(
      'Inspect, verify, and manage agent profiles in .agents/@montflow/profiles.',
    ),
    Command.withSubcommands([
      listCommand,
      showCommand,
      verifyCommand,
      doctorCommand,
      createCommand,
      modifyCommand,
      deleteCommand,
    ]),
    Command.provide(ProfileStore.Default),
  );
};
