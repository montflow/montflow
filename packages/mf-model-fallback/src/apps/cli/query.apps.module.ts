import { Effect, Option } from 'effect';
import {
  matchesGlob,
  unhealthyStatus,
  usage,
  type CommandFailure,
  type OutputFlags,
  type PayloadStatusValue,
} from '@montflow/cli';

/** Help for `--name`, shared by every list command. */
export const NAME_HELP =
  'Keep records whose name matches a glob: * any run of characters, ? one character.';

/** Help for `--names-only`, shared by every list command. */
export const NAMES_ONLY_HELP = 'Print only each name. Same as --fields name.';

/** Doctor's `--status` values. `ok` is any healthy row; the other two are the drift states. */
export const DOCTOR_STATUS_VALUES: ReadonlyArray<string> = ['ok', 'stale', 'missing'];

/** Fails when `--names-only` and `--fields` both pick the field list. Runs before any engine call. */
export const checkNamesOnly = (
  namesOnly: boolean,
  output: OutputFlags,
): Effect.Effect<void, CommandFailure> =>
  namesOnly && output.fields !== undefined
    ? Effect.fail(
        usage(
          '--names-only and --fields cannot be combined',
          'drop one of --names-only or --fields',
        ),
      )
    : Effect.void;

/** The output modes with the field list narrowed to `name` when `--names-only` is set. */
export const namesView = (namesOnly: boolean, output: OutputFlags): OutputFlags =>
  namesOnly ? { ...output, fields: ['name'] } : output;

/** Records whose `name` matches `--name`; every record when the flag is absent. */
export const matching = <R extends { readonly name: string }>(
  rows: ReadonlyArray<R>,
  pattern: Option.Option<string>,
): ReadonlyArray<R> =>
  Option.match(pattern, {
    onNone: () => rows,
    onSome: (glob) => rows.filter((row) => matchesGlob(glob, row.name)),
  });

/** Fails on a `--status` value outside the list doctor accepts. Runs before any engine call. */
export const checkStatus = (status: Option.Option<string>): Effect.Effect<void, CommandFailure> => {
  const value = Option.getOrUndefined(status);

  if (value === undefined) return Effect.void;

  return DOCTOR_STATUS_VALUES.includes(value)
    ? Effect.void
    : Effect.fail(usage(`unknown status: ${value}`, `--status ${DOCTOR_STATUS_VALUES.join('|')}`));
};

/** True when a doctor row's status is the one `--status` asked for. */
export const hasStatus = (wanted: Option.Option<string>, status: PayloadStatusValue): boolean =>
  Option.match(wanted, {
    onNone: () => true,
    onSome: (value) => (value === 'ok' ? !unhealthyStatus(status) : status === value),
  });
