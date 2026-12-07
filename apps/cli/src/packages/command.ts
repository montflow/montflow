import { Console, Effect, Option } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';
import * as Engines from './engines.ts';
import * as Renderers from './renderers.ts';

const opt = (value: Option.Option<string>): string | undefined => Option.getOrUndefined(value);

const dirFlag = Flag.String('dir').pipe(
  Flag.withDescription('Project directory. Defaults to the current working directory.'),
  Flag.optional,
);

const pmFlag = Flag.String('pm').pipe(
  Flag.withDescription('Package manager to use: bun or npm. Auto-detected when omitted.'),
  Flag.optional,
);

const globalFlag = Flag.Boolean('global').pipe(
  Flag.withDescription('Install or remove globally instead of in the current project.'),
  Flag.withDefault(false),
);

const jsonFlag = Flag.Boolean('json').pipe(
  Flag.withDescription('Print output as JSON.'),
  Flag.withDefault(false),
);

const namesArg = Argument.String('names').pipe(
  Argument.variadic({ min: 1 }),
  Argument.withDescription('Domain names (e.g. skills prompts, skills,prompts, or all).'),
);

const exitFailed = Effect.sync(() => {
  process.exitCode = 1;
});

const refuse = (message: string): Effect.Effect<void> =>
  Console.log(message).pipe(Effect.andThen(exitFailed));

const listCommand = Command.make('list', { dir: dirFlag, json: jsonFlag }, (config) =>
  Effect.gen(function* () {
    const dir = opt(config.dir) ?? process.cwd();
    const domains = yield* Engines.listDomains(dir);
    yield* Console.log(Renderers.list(domains, config.json));
  }),
).pipe(
  Command.withDescription('List all Montflow domain packages and whether they are installed.'),
);

const statusCommand = Command.make(
  'status',
  { dir: dirFlag, pm: pmFlag, global: globalFlag, json: jsonFlag },
  (config) =>
    Effect.gen(function* () {
      const dir = opt(config.dir) ?? process.cwd();
      const pm = yield* Engines.parsePackageManager(opt(config.pm));
      const report = yield* Engines.status(dir, { pm, global: config.global });
      yield* Console.log(Renderers.status(report, config.json));
    }).pipe(Effect.catch(refuse)),
).pipe(
  Command.withDescription('Show detected package manager, scope, and installed domain packages.'),
);

const installCommand = Command.make(
  'install',
  { names: namesArg, dir: dirFlag, pm: pmFlag, global: globalFlag },
  (config) =>
    Effect.gen(function* () {
      const dir = opt(config.dir) ?? process.cwd();
      const pm = yield* Engines.parsePackageManager(opt(config.pm));
      const result = yield* Engines.install(dir, config.names, { pm, global: config.global });
      yield* Console.log(Renderers.mutated(result));
    }).pipe(Effect.catch(refuse)),
).pipe(
  Command.withDescription(
    'Install one or more Montflow domain packages (or `all`) via bun or npm.',
  ),
);

const removeCommand = Command.make(
  'remove',
  { names: namesArg, dir: dirFlag, pm: pmFlag, global: globalFlag },
  (config) =>
    Effect.gen(function* () {
      const dir = opt(config.dir) ?? process.cwd();
      const pm = yield* Engines.parsePackageManager(opt(config.pm));
      const result = yield* Engines.remove(dir, config.names, { pm, global: config.global });
      yield* Console.log(Renderers.mutated(result));
    }).pipe(Effect.catch(refuse)),
).pipe(Command.withDescription('Remove one or more Montflow domain packages via bun or npm.'));

export const packagesCommand = Command.make('packages').pipe(
  Command.withDescription('Inspect, install, and remove optional Montflow domain packages.'),
  Command.withSubcommands([listCommand, statusCommand, installCommand, removeCommand]),
);
