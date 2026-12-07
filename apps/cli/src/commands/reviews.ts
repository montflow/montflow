import { Console, Effect, Option } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';
import type * as ReviewsPkg from '@montflow/reviews';

const opt = (value: Option.Option<string>): string | undefined => Option.getOrUndefined(value);

const optionalString = (name: string, description: string) =>
  Flag.String(name).pipe(Flag.withDescription(description), Flag.optional);

const optionalBoolean = (name: string, description: string) =>
  Flag.Boolean(name).pipe(Flag.withDescription(description), Flag.withDefault(false));

const dirFlag = optionalString('dir', 'Workspace root. Defaults to the working directory.');

const verboseFlag = optionalBoolean('verbose', 'Show per-item detail. Default is token-lean.');

const nameArg = Argument.String('name').pipe(
  Argument.withDescription('Review series name (the directory slug).'),
);

const scope = (dir: Option.Option<string>): ReviewsPkg.Cli.Engines.StoreScope => ({
  cwd: opt(dir) ?? process.cwd(),
});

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

const BINARY_DOCTOR_INVOCATION = 'mf reviews doctor';

const createFlags = {
  dir: dirFlag,
  name: nameArg,
  target: optionalString('target', 'What the series reviews. Defaults to the series name.'),
  profile: optionalString('profile', 'Reviewer profile to bind the series to.'),
  round: optionalString('round', 'Round directory to create. Default is the next free round.'),
};

export const makeCommand = (pkg: typeof ReviewsPkg) => {
  const { Engines, Renderers } = pkg.Cli;

  const doctorCommand = Command.make(
    'doctor',
    {
      check: optionalBoolean(
        'check',
        'Report only; never write. Non-zero when the skills are unusable.',
      ),
      dir: dirFlag,
      verbose: verboseFlag,
    },
    (config) =>
      Effect.gen(function* () {
        const root = opt(config.dir) ?? process.cwd();
        const result = yield* Engines.doctor(root, config.check, BINARY_DOCTOR_INVOCATION);
        yield* Console.log(Renderers.doctor(result));
        if (!result.healthy) yield* exitFailed;
        return yield* Effect.void;
      }).pipe(Effect.catch((message) => Console.log(message).pipe(Effect.andThen(exitFailed)))),
  ).pipe(Command.withDescription('Install or verify the packaged review skills.'));

  const listCommand = Command.make('list', { dir: dirFlag, verbose: verboseFlag }, (config) =>
    report(Engines.list(scope(config.dir)), (series) =>
      Renderers.list(series, { verbose: config.verbose }),
    ),
  ).pipe(Command.withDescription('List review series.'));

  const showCommand = Command.make(
    'show',
    {
      dir: dirFlag,
      round: optionalString('round', 'Round directory, e.g. 001. Default is the ledger.'),
      name: nameArg,
    },
    (config) =>
      report(Engines.show(scope(config.dir), config.name, opt(config.round)), (text) => text),
  ).pipe(Command.withDescription('Print a series ledger, or one round file.'));

  const verifyCommand = Command.make(
    'verify',
    {
      dir: dirFlag,
      name: Argument.String('name').pipe(
        Argument.withDescription('Review series name. Omit to verify every series.'),
        Argument.optional,
      ),
      all: optionalBoolean('all', 'Verify every series in the store.'),
      verbose: verboseFlag,
    },
    (config) =>
      Effect.gen(function* () {
        const name = opt(config.name);
        if (config.all || name === undefined) {
          const all = yield* Engines.verifyAll(scope(config.dir));
          yield* Console.log(Renderers.verifyAll(all, { verbose: config.verbose }));
          if (all.issueCount > 0) yield* exitFailed;
          return yield* Effect.void;
        }
        const verifyReport = yield* Engines.verifySeries(scope(config.dir), name);
        yield* Console.log(Renderers.verify(verifyReport, { verbose: config.verbose }));
        if (verifyReport.entries.some((entry) => !entry.result.valid)) yield* exitFailed;
        return yield* Effect.void;
      }).pipe(Effect.catch((message) => Console.log(message).pipe(Effect.andThen(exitFailed)))),
  ).pipe(
    Command.withDescription(
      'Mechanically verify one or every review series. Non-zero when any fails.',
    ),
  );

  const createCommand = Command.make('create', createFlags, (config) =>
    report(
      Engines.scaffold({
        ...scope(config.dir),
        name: config.name,
        target: opt(config.target),
        round: opt(config.round),
        profile: opt(config.profile),
      }),
      Renderers.created,
    ),
  ).pipe(Command.withDescription('Create a review series and its first round.'));

  const newCommand = Command.make('new', createFlags, (config) =>
    report(
      Engines.scaffold({
        ...scope(config.dir),
        name: config.name,
        target: opt(config.target),
        round: opt(config.round),
        profile: opt(config.profile),
      }),
      Renderers.created,
    ),
  ).pipe(Command.withDescription('Alias of `create`.'));

  const resumeCommand = Command.make('resume', { dir: dirFlag, name: nameArg }, (config) =>
    report(Engines.resume(scope(config.dir), config.name), Renderers.resumed),
  ).pipe(
    Command.withDescription('Show where an existing review left off, and the round to continue.'),
  );

  return Command.make('reviews').pipe(
    Command.withDescription(
      'Inspect, verify, and scaffold review series stored in .agents/@montflow/reviews.',
    ),
    Command.withSubcommands([
      doctorCommand,
      listCommand,
      showCommand,
      verifyCommand,
      createCommand,
      newCommand,
      resumeCommand,
    ]),
    Command.provide(Engines.Live),
  );
};
