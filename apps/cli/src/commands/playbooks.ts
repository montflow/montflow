import { Console, Effect, Option } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';
import type * as PlaybooksPkg from '@montflow/playbooks';

const INVOCATION = 'mf playbooks';

const exitFailed = Effect.sync(() => {
  process.exitCode = 1;
});

const writeRaw = (text: string): Effect.Effect<void> =>
  Effect.sync(() => {
    process.stdout.write(text);
  });

const optionalString = (name: string, description: string) =>
  Flag.String(name).pipe(Flag.withDescription(description), Flag.optional);

const optionalBoolean = (name: string, description: string) =>
  Flag.Boolean(name).pipe(Flag.withDescription(description), Flag.withDefault(false));

const dirFlag = optionalString('dir', 'Workspace root. Defaults to the working directory.');
const humanFlag = optionalBoolean('human', 'Render readable tables and glyphs.');
const verboseFlag = optionalBoolean('verbose', 'Add detail to the same output.');

const rootOf = (dir: Option.Option<string>): string => Option.getOrUndefined(dir) ?? process.cwd();

const refuse = (message: string): Effect.Effect<void> =>
  Console.log(message).pipe(Effect.andThen(exitFailed));

const namesArgument = Argument.String('names').pipe(
  Argument.withDescription('Playbook name or comma-separated names (e.g. feature,opening-a-pr).'),
);

export const makeCommand = (pkg: typeof PlaybooksPkg) => {
  const { Engines, Renderers } = pkg.Cli;

  const listCommand = Command.make(
    'list',
    { human: humanFlag, verbose: verboseFlag, dir: dirFlag },
    (config) =>
      Engines.list(rootOf(config.dir)).pipe(
        Effect.matchEffect({
          onFailure: refuse,
          onSuccess: (rows) => Console.log(Renderers.list(rows, config)),
        }),
      ),
  ).pipe(
    Command.withDescription(
      'Print the index: one `<name>: <description>` line per playbook. A row from the extension store ends in its `source=`.',
    ),
  );

  const showCommand = Command.make('show', { names: namesArgument, dir: dirFlag }, (config) =>
    Engines.show(rootOf(config.dir), config.names, INVOCATION).pipe(
      Effect.matchEffect({ onFailure: refuse, onSuccess: writeRaw }),
    ),
  ).pipe(
    Command.withDescription(
      'Print one or more playbooks (comma-separated) without YAML frontmatter, followed by a required-context footer when references exist.',
    ),
  );

  const verifyCommand = Command.make(
    'verify',
    {
      name: Argument.String('name').pipe(
        Argument.withDescription('Playbook name. Omit to verify the whole store.'),
        Argument.optional,
      ),
      all: optionalBoolean('all', 'Verify every playbook, shipped and extension.'),
      human: humanFlag,
      verbose: verboseFlag,
      dir: dirFlag,
    },
    (config) =>
      Effect.gen(function* () {
        const report = yield* Engines.verify(rootOf(config.dir), {
          name: Option.getOrUndefined(config.name),
          all: config.all,
          invocation: INVOCATION,
        });
        yield* Console.log(Renderers.verify(report, config));
        if (report.issueCount > 0) yield* exitFailed;
      }).pipe(Effect.catch(refuse)),
  ).pipe(
    Command.withDescription(
      'Mechanically verify playbook files, shipped and extension. Checks kind, DAG cycles, and references. Non-zero on any error.',
    ),
  );

  return Command.make(
    'playbooks',
    {
      names: Argument.String('names').pipe(
        Argument.withDescription(
          'Shorthand for `show <names>`: playbook name or comma-separated names.',
        ),
        Argument.optional,
      ),
      dir: dirFlag,
    },
    (config) =>
      Option.match(config.names, {
        onNone: () =>
          Engines.list(rootOf(config.dir)).pipe(
            Effect.matchEffect({
              onFailure: refuse,
              onSuccess: (rows) => Console.log(Renderers.list(rows, Renderers.AGENT)),
            }),
          ),
        onSome: (names) =>
          Engines.show(rootOf(config.dir), names, INVOCATION).pipe(
            Effect.matchEffect({ onFailure: refuse, onSuccess: writeRaw }),
          ),
      }),
  ).pipe(
    Command.withDescription(
      'Inspect and verify playbooks from .agents/@montflow/playbooks (extensions in .agents/@montflow/playbooks/extensions win over shipped copies). Run `mf playbooks <names>` or `list`, `show`, `verify`.',
    ),
    Command.withSubcommands([listCommand, showCommand, verifyCommand]),
    Command.provide(Engines.Live),
  );
};
