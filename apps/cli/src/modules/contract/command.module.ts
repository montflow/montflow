import { Context, Effect, Option } from 'effect';
import { Command } from 'effect/cli';
import { type CommandFailure } from './exit.module.js';
import { globalFlags, outputFlags, type OutputFlags } from './flags.module.js';
import { type OutputSchema } from './schema.module.js';

type GlobalValues = Command.Command.Config.Infer<typeof globalFlags>;

/** What a handler receives: the command's own flags, plus the parsed output modes. */
export type CommandInput<Config extends Command.Command.Config> = Command.Command.Config.Infer<
  Config & typeof globalFlags
> & {
  readonly output: OutputFlags;
};

/**
 * The help text: the description, then every output field with its type.
 * Verbose-only fields are marked.
 * @param description - what the command does
 * @param schema - the command's output schema
 * @returns the description with an `Output fields:` block
 */
export const helpText = (description: string, schema: OutputSchema): string => {
  const names = Object.keys(schema);
  const width = names.reduce((max, name) => Math.max(max, name.length), 0);

  const lines = names.map((name) => {
    const spec = schema[name];
    const marker = spec?.verbose === true ? ' (verbose)' : '';

    return `  ${name.padEnd(width)}  ${(spec?.type ?? '').padEnd(7)}  ${spec?.description ?? ''}${marker}`;
  });

  return [description, '', 'Output fields:', ...lines].join('\n');
};

/** A command's own description and output schema, kept on the command for generated references. */
export interface CommandMeta {
  readonly description: string;
  readonly output: OutputSchema;
}

/** Annotation key under which `defineCommand` stores a command's `CommandMeta`. */
export const CommandMetaKey = Context.Service<CommandMeta>('@montflow/cli/CommandMeta');

/**
 * The description and output schema a `defineCommand` command was made with.
 * @param command - any command
 * @returns its meta, or undefined for a command not made by `defineCommand`
 */
export const commandMetaOf = (command: {
  readonly annotations: Context.Context<never>;
}): CommandMeta | undefined =>
  Option.getOrUndefined(Context.getOption(command.annotations, CommandMetaKey));

/**
 * A command with the global output flags and its output schema. Every
 * command in the CLI is made here, so every command gets the same flags.
 * @param name - the command name
 * @param spec - description, output schema, and the command's own flags
 * @param handler - the command body; yields `respond(...)` with its rows
 * @returns an Effect CLI command
 */
export const defineCommand = <
  const Name extends string,
  const Config extends Command.Command.Config,
  E extends CommandFailure,
  R,
>(
  name: Name,
  spec: {
    readonly description: string;
    readonly output: OutputSchema;
    readonly config: Config;
  },
  handler: (input: CommandInput<Config>) => Effect.Effect<void, E, R>,
) =>
  Command.make(name, { ...spec.config, ...globalFlags }, (values) => {
    // SAFETY: `values` holds exactly the global flags merged into `spec.config`, so GlobalValues is the subset outputFlags reads.
    const output = outputFlags(values as GlobalValues);

    // SAFETY: Object.assign copies the parsed flags and adds only `output`, which is what CommandInput declares.
    return handler(Object.assign({}, values, { output }) as CommandInput<Config>);
  }).pipe(
    Command.withDescription(helpText(spec.description, spec.output)),
    Command.annotate(CommandMetaKey, { description: spec.description, output: spec.output }),
  );
