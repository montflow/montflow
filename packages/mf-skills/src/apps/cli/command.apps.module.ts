import { Console, Effect, Option } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';
import * as Doctor from '../doctor/index.js';
import * as Sync from '../sync/index.js';
import * as Engines from './engines.apps.module.js';
import * as Renderers from './renderers.apps.module.js';

const opt = (value: Option.Option<string>): string | undefined => Option.getOrUndefined(value);

const firstGiven = (...values: ReadonlyArray<string | undefined>): string | undefined =>
  values.find((value) => value !== undefined && value !== '');

const optionalString = (name: string, description: string) =>
  Flag.String(name).pipe(Flag.withDescription(description), Flag.optional);

const optionalBoolean = (name: string, description: string) =>
  Flag.Boolean(name).pipe(Flag.withDescription(description), Flag.withDefault(false));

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

const exitFailed = Effect.sync(() => {
  process.exitCode = 1;
});

const report = <A, R>(
  self: Effect.Effect<A, string, R>,
  render: (value: A) => string,
): Effect.Effect<void, never, R> =>
  self.pipe(
    Effect.matchEffect({
      onFailure: (message) => Console.log(message).pipe(Effect.andThen(exitFailed)),
      onSuccess: (value) => Console.log(render(value)),
    }),
  );

export const makeCommand = () => {
  const scope = (dir: Option.Option<string>): Engines.StoreScope => ({
    cwd: process.cwd(),
    dir: opt(dir),
  });

  const doctorCommand = Command.make(
    'doctor',
    {
      check: optionalBoolean('check', 'Report only; never write.'),
      dir: dirFlag,
      verbose: verboseFlag,
    },
    (config) =>
      Effect.gen(function* () {
        const root = opt(config.dir) ?? process.cwd();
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
      report(
        Effect.gen(function* () {
          const status = yield* Engines.resolveListStatus(opt(config.status));
          return yield* Engines.list(scope(config.dir), { status });
        }),
        (skills) => Renderers.list(skills, { verbose: config.verbose, status: opt(config.status) }),
      ),
  ).pipe(Command.withDescription('List stored skill names.'));

  const showCommand = Command.make('show', { dir: dirFlag, name: nameArg }, (config) =>
    report(Engines.load(scope(config.dir), config.name), Renderers.show),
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
        const result = yield* Engines.verify(scope(config.dir), opt(config.name));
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
      report(
        Engines.create(scope(config.dir), {
          name: config.name,
          description: config.description,
          body: opt(config.body) ?? '',
          author: opt(config.author),
          version: opt(config.version),
          license: opt(config.license),
          groups: csv(opt(config.groups)),
          dependencies: csv(opt(config.dependencies)),
        }),
        Renderers.created,
      ),
  ).pipe(Command.withDescription('Create a skill file from flags.'));

  const modifyCommand = Command.make('modify', { ...editFlags, name: nameArg }, (config) =>
    report(
      Engines.modify(scope(config.dir), {
        name: config.name,
        description: opt(config.description),
        body: opt(config.body),
        author: opt(config.author),
        version: opt(config.version),
        license: opt(config.license),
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
    report(Engines.remove(scope(config.dir), config.name), () => Renderers.deleted(config.name)),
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
          from: firstGiven(opt(config.source), opt(config.from)),
          dir: firstGiven(opt(config.target), opt(config.dir)) ?? process.cwd(),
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
