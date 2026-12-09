/** The value types a field can carry. Every output mode renders from these. */
export type FieldType = 'string' | 'number' | 'boolean';

/**
 * One output field, declared once per command. `verbose` fields print only
 * with `--verbose` (or when named in `--fields`).
 */
export interface FieldSpec {
  readonly type: FieldType;
  readonly description: string;
  readonly verbose?: boolean;
}

export type OutputSchema = Readonly<Record<string, FieldSpec>>;

type ValueOf<T extends FieldType> = T extends 'string'
  ? string
  : T extends 'number'
    ? number
    : boolean;

/** One record a command emits, typed from its schema. */
export type Row<S extends OutputSchema> = { readonly [K in keyof S]: ValueOf<S[K]['type']> };

const FIELD_NAME = /^[a-z][a-z0-9-]*$/;

/**
 * Declares a command's output fields. Field names are the CLI surface
 * (`--fields`, `key=value` keys, JSON keys), so they must be lowercase words.
 * @param schema - fields keyed by name, in print order
 * @returns the same schema, typed for `Row`
 * @throws when a field name breaks the naming rule (a declaration bug)
 */
export const defineOutput = <const S extends OutputSchema>(schema: S): S => {
  for (const name of Object.keys(schema)) {
    if (!FIELD_NAME.test(name)) {
      throw new Error(`output field "${name}" must match ${FIELD_NAME.source}`);
    }
  }

  return schema;
};

/**
 * The fields a command prints when no `--fields` is given: schema order, with
 * verbose-only fields included only under `--verbose`.
 * @param schema - the command's output schema
 * @param verbose - whether `--verbose` is set
 * @returns field names in print order
 */
export const defaultFields = (schema: OutputSchema, verbose: boolean): ReadonlyArray<string> =>
  Object.keys(schema).filter((name) => verbose || schema[name]?.verbose !== true);
