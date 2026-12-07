import { Option } from 'effect';
import { Flag } from 'effect/cli';

/**
 * The global output flags. Every command made by `defineCommand` gets all of
 * them; a command cannot opt out.
 */
export const globalFlags = {
  human: Flag.Boolean('human').pipe(
    Flag.withDescription('Render aligned tables, glyphs, and a summary line.'),
    Flag.withDefault(false),
  ),
  verbose: Flag.Boolean('verbose').pipe(
    Flag.withDescription('Add the verbose-only fields. Never removes or reorders fields.'),
    Flag.withDefault(false),
  ),
  json: Flag.Boolean('json').pipe(
    Flag.withDescription('Print the same fields as one JSON array.'),
    Flag.withDefault(false),
  ),
  fields: Flag.String('fields').pipe(
    Flag.withDescription('Comma-separated output fields to print, in the order given.'),
    Flag.optional,
  ),
  count: Flag.Boolean('count').pipe(
    Flag.withDescription('Print only the number of records.'),
    Flag.withDefault(false),
  ),
};

/** Parsed output modes, as a command handler sees them. */
export interface OutputFlags {
  readonly human: boolean;
  readonly verbose: boolean;
  readonly json: boolean;
  readonly count: boolean;
  /** Field names from `--fields`, or `undefined` when the flag is absent. */
  readonly fields: ReadonlyArray<string> | undefined;
}

/**
 * Turns the parsed global flag values into `OutputFlags`.
 * @param values - the global flag values from Effect CLI
 * @returns output modes with `--fields` split into names
 */
export const outputFlags = (values: {
  readonly human: boolean;
  readonly verbose: boolean;
  readonly json: boolean;
  readonly count: boolean;
  readonly fields: Option.Option<string>;
}): OutputFlags => ({
  human: values.human,
  verbose: values.verbose,
  json: values.json,
  count: values.count,
  fields: Option.match(values.fields, {
    onNone: () => undefined,
    onSome: (text) =>
      text
        .split(',')
        .map((name) => name.trim())
        .filter((name) => name !== ''),
  }),
});
