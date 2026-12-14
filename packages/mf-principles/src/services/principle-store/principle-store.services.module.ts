import { Context, Effect, FileSystem, Layer, Path, Schema } from 'effect';
import * as Extension from '../../modules/extension/index.js';
import * as Principle from '../../modules/principle/index.js';
import { MarkdownStore } from '../markdown-store/index.js';

/** Failure when the principle store or one of its files cannot be read. */
export class StoreError extends Schema.TaggedError<StoreError>()('PrincipleStore.StoreError', {
  message: Schema.String,
}) {}

/** One principle file, undecoded. */
export type RawEntry = Extension.RawEntry;

/** Reserved directory names inside the shipped store that are not principles. */
const RESERVED_SHIPPED_DIRS: ReadonlySet<string> = new Set([Principle.EXTENSIONS_SUBDIR]);

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const read = (
    root: string,
    dir: ReadonlyArray<string>,
    options?: MarkdownStore.ReadEntriesOptions,
  ) =>
    MarkdownStore.readEntries(fs, path, path.join(root, ...dir), Principle.FILE, options).pipe(
      Effect.mapError((message) => new StoreError({ message })),
    );

  /**
   * Every directory in the shipped store,
   * `<root>/.agents/@montflow/principles`, undecoded and name-sorted, skipping
   * the reserved `extensions` directory so it is never treated as a principle.
   * A missing store is an empty list.
   * @param root - workspace root
   * @returns every shipped entry's name and raw contents
   */
  const readAllRaw = Effect.fn('PrincipleStore.readAllRaw')(function* (root: string) {
    return yield* read(root, Principle.STORE_DIR, { exclude: RESERVED_SHIPPED_DIRS });
  });

  /**
   * Every directory in the repo's extension store,
   * `<root>/.agents/@montflow/principles/extensions`, read the same way as the
   * shipped store.
   * @param root - workspace root
   * @returns every extension entry's name and raw contents
   */
  const readExtensionsRaw = Effect.fn('PrincipleStore.readExtensionsRaw')(function* (root: string) {
    return yield* read(root, Principle.EXTENSION_DIR);
  });

  /**
   * What a reader sees: each extension over the shipped entry of its name.
   * @param root - workspace root
   * @returns the resolved entries, name-sorted, and the extensions that did not resolve
   */
  const resolve = Effect.fn('PrincipleStore.resolve')(function* (root: string) {
    const [shipped, extensions] = yield* Effect.all([readAllRaw(root), readExtensionsRaw(root)]);

    return Extension.resolve(shipped, extensions, Principle.KIND);
  });

  /**
   * Write one extension's PRINCIPLE.md through a temp file in its directory, so
   * a reader never sees a partial file. Unchanged bytes are left alone.
   * @param root - workspace root
   * @param name - the extension directory slug, already verified
   * @param text - the document to write
   * @param mode - `create` fails when the file already exists; `modify` replaces it
   */
  const writeExtension = Effect.fn('PrincipleStore.writeExtension')(
    function* (root: string, name: string, text: string, mode: 'create' | 'modify') {
      const dir = path.join(root, ...Principle.EXTENSION_DIR, name);
      const file = path.join(dir, Principle.FILE);
      const before = yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => undefined));

      if (before === text) return;

      yield* fs.makeDirectory(dir, { recursive: true });
      const temporary = yield* fs.makeTempFileScoped({ directory: dir, prefix: '.principle-' });
      yield* fs.writeFileString(temporary, text);

      if (mode === 'create') yield* fs.link(temporary, file);
      else yield* fs.rename(temporary, file);
    },
    Effect.scoped,
    Effect.mapError((cause) => new StoreError({ message: cause.message })),
  );

  return { readAllRaw, readExtensionsRaw, resolve, writeExtension } as const;
});

export const Id = '@montflow/PrincipleStore';

export type Id = typeof Id;

export type Impl = Effect.Success<typeof make>;

export class PrincipleStore extends Context.Service<PrincipleStore, Impl>()(Id) {}

export const Default = Layer.effect(PrincipleStore, make);
