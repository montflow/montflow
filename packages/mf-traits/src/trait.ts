import { Data, Effect, Schema } from 'effect';
import { parse, stringify } from 'yaml';

export class TraitError extends Data.TaggedError('TraitError')<{
  readonly path: string;
  readonly message: string;
}> {}

export const TraitName = Schema.String.check(
  Schema.isPattern(/^(?!trait-)[a-z0-9]+(?:-[a-z0-9]+)*$/, {
    message: 'Use lowercase kebab-case without a trait- prefix.',
  }),
  Schema.isMaxLength(80),
);

const Nonblank = Schema.String.check(
  Schema.isPattern(/\S/, { message: 'Expected nonblank text.' }),
);

const Header = Schema.Struct({
  name: TraitName,
  subject: Nonblank,
  requirement: Nonblank,
  purpose: Nonblank,
  applicability: Schema.optionalKey(Nonblank),
  author: Schema.optionalKey(Nonblank),
  source: Schema.optionalKey(Nonblank),
});

export const Trait = Schema.Struct({ ...Header.fields, body: Schema.String });

export type Trait = typeof Trait.Type;

export type TraitInput = typeof Header.Type & { readonly body?: string };

export type TraitPatch = Partial<Omit<Trait, 'name'>>;

export const validateTrait = (input: TraitInput) =>
  Schema.decodeUnknownEffect(Trait)(
    { body: '', ...input },
    {
      onExcessProperty: 'error',
      errors: 'all',
    },
  ).pipe(Effect.mapError((error) => new TraitError({ path: input.name, message: error.message })));

export const parseTrait = Effect.fn('Traits.parse')(function* (text: string, path = '<trait>') {
  const match = /^\uFEFF?---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text);

  if (match?.[1] === undefined) {
    return yield* Effect.fail(
      new TraitError({ path, message: 'Wrap YAML frontmatter in --- lines.' }),
    );
  }

  const yaml = match[1];

  const raw = yield* Effect.try({
    try: () => parse(yaml, { maxAliasCount: 0 }),
    catch: (cause) => new TraitError({ path, message: `Invalid YAML: ${String(cause)}` }),
  });

  const header = yield* Schema.decodeUnknownEffect(Header)(raw, {
    onExcessProperty: 'error',
    errors: 'all',
  }).pipe(Effect.mapError((error) => new TraitError({ path, message: error.message })));

  return { ...header, body: text.slice(match[0].length) };
});

export const serializeTrait = ({ body, ...header }: Trait): string =>
  `---\n${stringify(header, { lineWidth: 0 })}---\n${body}`;
