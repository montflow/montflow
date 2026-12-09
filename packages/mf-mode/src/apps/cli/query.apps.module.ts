import { Effect, Option } from 'effect';
import { matchesGlob, usage, type CommandFailure, type OutputFlags } from '@montflow/cli';
import { optionalBoolean, optionalString } from '@montflow/version/cli';

/**
 * The query flags for `mf mode` list commands: `--name <glob>` keeps the
 * records whose name matches, and `--names-only` prints just that name field.
 * Both apply before the records reach `respond`, so `--count` counts what is
 * left after filtering.
 */

export const nameFlag = optionalString(
  'name',
  'Keep only names matching a glob: * any run of characters, ? one character.',
);

export const namesOnlyFlag = optionalBoolean(
  'names-only',
  'Print only the name field. Same as --fields with that field; not combined with --fields.',
);

/**
 * Keeps the rows whose name matches the glob, when one is given.
 * @param rows - the records the engine returned
 * @param glob - the `--name` pattern, if any
 * @param nameOf - the name of one record
 * @returns the rows in their original order
 */
export const byName = <T>(
  rows: ReadonlyArray<T>,
  glob: Option.Option<string>,
  nameOf: (row: T) => string,
): ReadonlyArray<T> =>
  Option.match(glob, {
    onNone: () => rows,
    onSome: (pattern) => rows.filter((row) => matchesGlob(pattern, nameOf(row))),
  });

/**
 * Output flags with `--names-only` applied: prints only `nameField`.
 * @param output - the parsed output modes
 * @param nameField - the command's name field
 * @param enabled - whether `--names-only` was passed
 * @returns the output modes to print with, or a usage error
 */
export const namesOnly = (
  output: OutputFlags,
  nameField: string,
  enabled: boolean,
): Effect.Effect<OutputFlags, CommandFailure> => {
  if (!enabled) return Effect.succeed(output);

  if (output.fields !== undefined) {
    return Effect.fail(
      usage('--names-only and --fields cannot be combined', 'drop one of --names-only or --fields'),
    );
  }

  return Effect.succeed({ ...output, fields: [nameField] });
};
