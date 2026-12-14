import { Console, Effect, Schema } from 'effect';
import { usage, type CommandFailure } from './exit.module.js';
import { type OutputFlags } from './flags.module.js';
import { record, summary, table, type Scalar } from './renderers.module.js';
import { defaultFields, type OutputSchema, type Row } from './schema.module.js';

/** Field names this run prints, in print order, validated against the schema. */
export const resolveOutputFields = (
  schema: OutputSchema,
  flags: OutputFlags,
): Effect.Effect<ReadonlyArray<string>, CommandFailure> => {
  if (flags.human && flags.json) {
    return Effect.fail(
      usage('--human and --json cannot be combined', 'drop one of --human or --json'),
    );
  }

  const known = Object.keys(schema);

  if (flags.fields === undefined) return Effect.succeed(defaultFields(schema, flags.verbose));

  if (flags.fields.length === 0) {
    return Effect.fail(usage('--fields needs at least one name', `--fields ${known.join(',')}`));
  }

  const unknown = flags.fields.filter((name) => !known.includes(name));

  if (unknown.length > 0) {
    return Effect.fail(
      usage(`unknown field: ${unknown.join(', ')}`, `--fields ${known.join(',')}`),
    );
  }

  return Effect.succeed(flags.fields);
};

const valueOf = (row: Readonly<Record<string, Scalar>>, name: string): Scalar => row[name] ?? '';

/**
 * Renders rows in the output mode the flags pick and prints them. Precedence:
 * `--count`, then `--json`, then `--human`, then the agent default. `--human`
 * with `--json` is a usage error. Empty output prints nothing.
 * @param schema - the command's output schema
 * @param rows - the records the engine returned
 * @param flags - parsed output modes
 * @returns an effect that prints to stdout, or fails with a usage error
 */
export const respond = <S extends OutputSchema>(
  schema: S,
  rows: ReadonlyArray<Row<S>>,
  flags: OutputFlags,
): Effect.Effect<void, CommandFailure> =>
  Effect.gen(function* () {
    const names = yield* resolveOutputFields(schema, flags);

    if (flags.count) return yield* Console.log(String(rows.length));

    if (flags.json) {
      const records = rows.map((row) =>
        Object.fromEntries(names.map((name) => [name, valueOf(row, name)])),
      );

      return yield* Console.log(Schema.encodeSync(Schema.fromJsonString(Schema.Json))(records));
    }

    if (flags.human) {
      const body = rows.map((row) => names.map((name) => String(valueOf(row, name))));
      const count = `${rows.length} ${rows.length === 1 ? 'row' : 'rows'}`;
      const columns = process.stdout.columns ?? 80;

      const grid = table(
        names.map((name) => name.toUpperCase()),
        body,
        flags.verbose ? undefined : columns,
      );

      return yield* Console.log(`${grid}\n${summary([count])}`);
    }

    const lines = rows.map((row) => record(names.map((name) => [name, valueOf(row, name)])));

    if (lines.length > 0) yield* Console.log(lines.join('\n'));
  });
