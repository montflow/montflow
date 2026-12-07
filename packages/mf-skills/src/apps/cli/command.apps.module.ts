import { Console, Effect, Option } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';
import {
  exitFailed,
  optionalBoolean,
  optionalString,
  reportCommandResult,
} from '@montflow/version/cli';
import * as Doctor from '../doctor/index.js';
import * as Sync from '../sync/index.js';
import * as Engines from './engines.apps.module.js';
import * as Renderers from './renderers.apps.module.js';

const firstGiven = (...values: ReadonlyArray<string | undefined>): string | undefined =>
  values.find((value) => value !== undefined && value !== '');

const dirFlag = optionalString(
  'dir',
  'Workspace root containing .agents/skills. Defaults to the working directory.',
);

const sourceFlag = optionalString(
  'source',
  'Checkout to copy skills from. Defaults to the checkout this package runs from.',
);

const fromFlag = optionalString('from', 'Alias for --source.');

const targetFlag = optionalString(
  'target',
  'Workspace root to write .agents/skills into. Defaults to the working directory.',
);

const targetAliasFlag = optionalString('dir', 'Alias for --target.');

const verboseFlag = optionalBoolean('verbose', 'Show per-item detail. Default is token-lean.');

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

const scope = (dir: Option.Option<string>): Engines.StoreScope => ({
  cwd: process.cwd(),
  dir: Option.getOrUndefined(dir),
});

export const makeCommand = () => {
  const doctorCommand = Command.make(
    'doctor',
    {
      check: optionalBoolean('check', 'Report only; never write.'),
      dir: dirFlag,
      verbose: verboseFlag,
    },
    (config) =>
      Effect.gen(function* () {
        const root = Option.getOrUndefined(config.dir) ?? process.cwd();

        const result = yield* Doctor.runDoctor(root, {
          check: config.check,
          invocation: 'mf skills doctor',
        });

        yield* Console.log(Renderers.doctor(result));

        if (!result.healthy) yield* exitFailed;

        return yield* Effect.void;
      }).pipe(Effect.catch((message) => Console.log(message).pipe(Effect.andThen(exitFailed)))),
  ).pipe(Command.withDescription('Install or verify the packaged skill-authoring skills.'));

  const listCommand = Command.make(
    'list',
    {
      dir: dirFlag,
      status: optionalString(
        'status',
        'Keep only skills whose file verifies (valid) or fails verification (invalid).',
      ),
      verbose: verboseFlag,
    },
    (config) =>
      reportCommandResult(
        Effect.gen(function* () {
          const status = yield* Engines.resolveListStatus(Option.getOrUndefined(config.status));

          return yield* Engines.list(scope(config.dir), { status });
        }),
        (skills) =>
          Renderers.list(skills, {
            verbose: config.verbose,
            status: Option.getOrUndefined(config.status),
          }),
      ),
  ).pipe(Command.withDescription('List stored skill names.'));

  const showCommand = Command.make('show', { dir: dirFlag, name: nameArg }, (config) =>
    reportCommandResult(Engines.load(scope(config.dir), config.name), Renderers.show),
  ).pipe(Command.withDescription('Print a skill raw SKILL.md.'));

  const verifyCommand = Command.make(
    'verify',
    {
      dir: dirFlag,
      name: Argument.String('name').pipe(
        Argument.withDescription('Skill name; omit to verify every skill.'),
        Argument.optional,
      ),
      verbose: verboseFlag,
    },
    (config) =>
      Effect.gen(function* () {
        const result = yield* Engines.verify(scope(config.dir), Option.getOrUndefined(config.name));
        yield* Console.log(Renderers.verify(result, { verbose: config.verbose }));

        if (!result.valid) yield* exitFailed;

        return yield* Effect.void;
      }).pipe(Effect.catch((message) => Console.log(message).pipe(Effect.andThen(exitFailed)))),
  ).pipe(Command.withDescription('Mechanically verify skill files. Non-zero when any fails.'));

  const createCommand = Command.make(
    'create',
    {
      ...editFlags,
      name: nameArg,
      description: Flag.String('description').pipe(
        Flag.withDescription('One or two sentences saying when to use the skill.'),
      ),
    },
    (config) =>
      reportCommandResult(
        Engines.create(scope(config.dir), {
          name: config.name,
          description: config.description,
          body: Option.getOrUndefined(config.body) ?? '',
          author: Option.getOrUndefined(config.author),
          version: Option.getOrUndefined(config.version),
          license: Option.getOrUndefined(config.license),
          groups: csv(Option.getOrUndefined(config.groups)),
          dependencies: csv(Option.getOrUndefined(config.dependencies)),
        }),
        Renderers.created,
      ),
  ).pipe(Command.withDescription('Create a skill file from flags.'));

  const modifyCommand = Command.make('modify', { ...editFlags, name: nameArg }, (config) =>
    reportCommandResult(
      Engines.modify(scope(config.dir), {
        name: config.name,
        description: Option.getOrUndefined(config.description),
        body: Option.getOrUndefined(config.body),
        author: Option.getOrUndefined(config.author),
        version: Option.getOrUndefined(config.version),
        license: Option.getOrUndefined(config.license),
        groups: Option.match(config.groups, {
          onNone: () => undefined,
          onSome: (value) => csv(value),
        }),
        dependencies: Option.match(config.dependencies, {
          onNone: () => undefined,
          onSome: (value) => csv(value),
        }),
      }),
      Renderers.saved,
    ),
  ).pipe(Command.withDescription('Update a skill file in place.'));

  const deleteCommand = Command.make('delete', { dir: dirFlag, name: nameArg }, (config) =>
    reportCommandResult(Engines.remove(scope(config.dir), config.name), () =>
      Renderers.deleted(config.name),
    ),
  ).pipe(Command.withDescription('Delete a skill directory.'));

  const syncCommand = Command.make(
    'sync',
    {
      source: sourceFlag,
      target: targetFlag,
      check: optionalBoolean(
        'check',
        'Report only; never write. Non-zero when the target is behind.',
      ),
      verbose: verboseFlag,
      from: fromFlag,
      dir: targetAliasFlag,
    },
    (config) =>
      Effect.gen(function* () {
        const result = yield* Sync.runSync({
          from: firstGiven(
            Option.getOrUndefined(config.source),
            Option.getOrUndefined(config.from),
          ),
          dir:
            firstGiven(Option.getOrUndefined(config.target), Option.getOrUndefined(config.dir)) ??
            process.cwd(),
          check: config.check,
          cwd: process.cwd(),
          invocation: 'mf skills sync',
        });

        yield* Console.log(Renderers.sync(result, { verbose: config.verbose }));

        if (result.check && result.drifted) {
          yield* Console.log(Renderers.syncRefusal(result));
          yield* exitFailed;
        }

        return yield* Effect.void;
      }).pipe(Effect.catch((message) => Console.log(message).pipe(Effect.andThen(exitFailed)))),
  ).pipe(
    Command.withDescription('Copy a checkout public skills into a workspace .agents/skills store.'),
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
