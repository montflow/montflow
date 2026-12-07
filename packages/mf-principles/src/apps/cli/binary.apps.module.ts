import { Console, Effect, Option } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';
import { Cli } from '@montflow/version';
import type { BuildInfo } from '@montflow/version';
import packageJson from '../../../package.json' with { type: 'json' };
import * as Engines from './engines.apps.module.js';
import * as Renderers from './renderers.apps.module.js';

/**
 * The `mf-principles` binary's command tree, built with `effect/cli`.
 *
 * Every handler is a one-liner over `Engines` plus a `Renderers` function. A
 * refusal prints its fix-it line and sets `process.exitCode` inside the
 * handler, never `process.exit`, so buffered stdout is flushed. `--dir` is the
 * workspace root.
 */

/** This package's root: three levels up from `src/apps/cli`. */
export const PACKAGE_ROOT = `${import.meta.dirname}/../../..`;

export const PACKAGE_IDENTITY = {
  name: packageJson.name,
  version: packageJson.version,
} satisfies BuildInfo.GeneratedIdentity;

export const INVOCATION = Engines.INVOCATION;

/** Every subcommand this binary accepts. */
export const COMMANDS = ['list', 'show', 'verify', 'version'] as const;

export const exitFailed = Effect.sync(() => {
  process.exitCode = 1;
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

/** Print text byte for byte: stdout only, never an added newline. */
export const writeRaw = (text: string): Effect.Effect<void> =>
  Effect.sync(() => {
    process.stdout.write(text);
  });

const namesArgument = Argument.String('names').pipe(
  Argument.withDescription('One principle slug or comma-separated slugs (e.g. a,b,c).'),
);

const runShow = (root: string, names: string) =>
  Engines.show(root, names, INVOCATION).pipe(
    Effect.matchEffect({
      onFailure: refuse,
      onSuccess: (entries) => writeRaw(Renderers.show(entries)),
    }),
  );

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
    'Print the index: one `<name>: <description>` line per principle. A row from the extension store ends in its `source=`.',
  ),
);

const showCommand = Command.make('show', { names: namesArgument, dir: dirFlag }, (config) =>
  runShow(rootOf(config.dir), config.names),
).pipe(
  Command.withDescription(
    'Print one or more principles (body only, YAML frontmatter stripped). Accepts a single slug or comma-separated slugs.',
  ),
);

const verifyCommand = Command.make(
  'verify',
  {
    name: Argument.String('name').pipe(
      Argument.withDescription('Principle name. Omit to verify the whole store.'),
      Argument.optional,
    ),
    all: optionalBoolean('all', 'Verify every principle, shipped and extension.'),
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

      // Warnings do not fail: only an error-severity finding does.
      if (report.issueCount > 0) yield* exitFailed;
    }).pipe(Effect.catch(refuse)),
).pipe(
  Command.withDescription(
    'Mechanically verify principle files, shipped and extension. Non-zero on any error.',
  ),
);

/** The root command the binary runs. Accepts `<names>` directly as shorthand for `show <names>`. */
export const rootCommand = Command.make(
  INVOCATION,
  {
    names: namesArgument.pipe(Argument.optional),
    dir: dirFlag,
  },
  (config) =>
    Option.match(config.names, {
      onNone: () =>
        refuse(
          `usage: ${INVOCATION} <names> | list | show <names> | verify [name] | version (run \`${INVOCATION} --help\` for details)`,
        ),
      onSome: (names) => runShow(rootOf(config.dir), names),
    }),
).pipe(
  Command.withDescription(
    'mf-principles: inspect, batch-read, and verify principles in .agents/@montflow/principles and extensions in .agents/@montflow/principles/extensions.',
  ),
  Command.withSubcommands([
    listCommand,
    showCommand,
    verifyCommand,
    Cli.versionCommand({ packageRoot: PACKAGE_ROOT, generated: PACKAGE_IDENTITY }),
  ]),
  Command.provide(Engines.Live),
);
