import { Effect, FileSystem, Path, Result, Schema } from 'effect';
import {
  type Trait,
  TraitError,
  type TraitInput,
  TraitName,
  type TraitPatch,
  parseTrait,
  serializeTrait,
  validateTrait,
} from './trait.ts';

const failure = (path: string, message: string) => Effect.fail(new TraitError({ path, message }));

const resolveStore = Effect.fn('Traits.resolveStore')(function* (dir: string, create: boolean) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  let current = yield* fs.realPath(dir);

  for (const part of ['.agents', 'traits']) {
    current = path.join(current, part);

    if (!(yield* fs.exists(current))) {
      if (!create) return undefined;

      yield* fs.makeDirectory(current);
    }

    if ((yield* fs.realPath(current)) !== current) {
      return yield* failure(
        current,
        'Use a real directory for the trait store. Symlinks are unsafe.',
      );
    }
  }

  return current;
});

const readTrait = Effect.fn('Traits.read')(function* (file: string) {
  const fs = yield* FileSystem.FileSystem;

  if ((yield* fs.realPath(file)) !== file || (yield* fs.stat(file)).type !== 'File') {
    return yield* failure(file, 'Use a regular Markdown file. Symlinks are unsafe.');
  }

  return yield* parseTrait(yield* fs.readFileString(file), file);
});

const inspect = Effect.fn('Traits.inspect')(function* (dir: string, name?: string) {
  if (name !== undefined && !Schema.is(TraitName)(name)) {
    return yield* failure(
      name,
      'Use a lowercase kebab-case name up to 80 characters without a trait- prefix.',
    );
  }

  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const store = yield* resolveStore(dir, false);
  const traits: Trait[] = [];
  const errors: TraitError[] = [];
  const declared = new Map<string, string>();

  if (store !== undefined) {
    for (const entry of (yield* fs.readDirectory(store)).toSorted()) {
      if (!entry.endsWith('.md')) continue;

      const file = path.join(store, entry);
      const result = yield* readTrait(file).pipe(Effect.result);
      const requested = name === undefined || entry === `${name}.md`;

      if (Result.isFailure(result)) {
        if (requested) errors.push(new TraitError({ path: file, message: result.failure.message }));

        continue;
      }

      const trait = result.success;

      if (!requested && trait.name !== name) continue;

      const previous = declared.get(trait.name);

      if (previous !== undefined) {
        errors.push(
          new TraitError({
            path: file,
            message: `Duplicate name "${trait.name}" also declared in ${previous}.`,
          }),
        );
      }

      declared.set(trait.name, file);

      if (entry !== `${trait.name}.md`) {
        errors.push(
          new TraitError({
            path: file,
            message: `Name "${trait.name}" conflicts with filename. Use ${trait.name}.md or change name.`,
          }),
        );
      } else {
        traits.push(trait);
      }
    }
  }

  return { traits, errors };
});

export const verifyTraits = Effect.fn('Traits.verify')(function* (dir: string, name?: string) {
  const { traits, errors } = yield* inspect(dir, name);

  if (name !== undefined && traits.length === 0 && errors.length === 0) {
    const path = yield* Path.Path;

    errors.push(
      new TraitError({
        path: path.join(dir, '.agents', 'traits', `${name}.md`),
        message: `Trait "${name}" not found. Run mf traits list.`,
      }),
    );
  }

  return { traits, errors };
});

export const listTraits = Effect.fn('Traits.list')(function* (dir: string) {
  const { traits, errors } = yield* verifyTraits(dir);

  if (errors[0]) return yield* Effect.fail(errors[0]);

  return traits;
});

export const showTrait = Effect.fn('Traits.show')(function* (dir: string, name: string) {
  const { traits, errors } = yield* inspect(dir, name);

  if (errors[0]) return yield* Effect.fail(errors[0]);

  const trait = traits[0];

  if (!trait) return yield* failure(dir, `Trait "${name}" not found.`);

  return trait;
});

const writeTrait = Effect.fn('Traits.write')(function* (
  dir: string,
  input: TraitInput,
  mode: 'create' | 'modify',
) {
  const trait = yield* validateTrait(input);
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const store = yield* resolveStore(dir, mode === 'create');

  if (store === undefined) return yield* failure(dir, 'Trait store no longer exists.');

  const file = path.join(store, `${trait.name}.md`);

  if (mode === 'create') {
    if (yield* fs.exists(file))
      return yield* failure(file, 'Trait already exists. Use mf traits modify.');

    const { errors } = yield* inspect(dir, trait.name);

    if (errors[0]) return yield* Effect.fail(errors[0]);
  }

  const stage = yield* fs.makeTempDirectoryScoped({ directory: store, prefix: '.trait-' });
  const temp = path.join(stage, 'pending');

  yield* fs.writeFileString(temp, serializeTrait(trait), { flag: 'wx' });

  if (mode === 'create') yield* fs.link(temp, file);
  else yield* fs.rename(temp, file);

  return trait;
});

export const createTrait = (dir: string, input: TraitInput) =>
  writeTrait(dir, input, 'create').pipe(Effect.scoped);

export const modifyTrait = Effect.fn('Traits.modify')(function* (
  dir: string,
  name: string,
  patch: TraitPatch,
) {
  const current = yield* showTrait(dir, name);

  return yield* writeTrait(dir, { ...current, ...patch, name }, 'modify').pipe(Effect.scoped);
});

export const traitNames = (dir: string) =>
  verifyTraits(dir).pipe(
    Effect.map(({ traits }): ReadonlySet<string> => new Set(traits.map((trait) => trait.name))),
    Effect.mapError((error) => error.message),
  );
