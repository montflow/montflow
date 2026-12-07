import { Effect, type FileSystem, type Path } from 'effect';
import type { RawEntry } from '../../modules/extension/index.js';

/**
 * The directory reads the principle store uses: one directory per entry, each
 * holding one markdown file. Every store, shipped or extension, is read the
 * same way, so a missing store is empty in both.
 */

/** The entries of a store that does not exist yet. */
const EMPTY: ReadonlyArray<RawEntry> = [];

/** Optional filtering when scanning a store directory. */
export interface ReadEntriesOptions {
  /** Directory names to skip (for example the reserved `extensions` directory). */
  readonly exclude?: ReadonlySet<string> | undefined;
}

/**
 * Every directory in a store as `{ name, raw }`, without decoding, so
 * `verify` can report a corrupt file instead of missing it. A directory with
 * no readable entry file yields empty bytes, which verification rejects. A
 * missing store is an empty list.
 * @param fs - file system
 * @param path - path helpers
 * @param dir - store directory
 * @param file - the file each entry directory holds
 * @param options - optional directory names to exclude from scanning
 * @returns every entry's name and raw contents, name-sorted, failing with a message when the store cannot be listed
 */
export const readEntries = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  dir: string,
  file: string,
  options?: ReadEntriesOptions,
): Effect.Effect<ReadonlyArray<RawEntry>, string> =>
  Effect.gen(function* () {
    const exists = yield* fs.exists(dir).pipe(Effect.orElseSucceed(() => false));

    if (!exists) return EMPTY;

    const entries = yield* fs
      .readDirectory(dir)
      .pipe(Effect.mapError((cause) => `Cannot read '${dir}': ${cause.message}`));

    const exclude = options?.exclude;

    const candidates = entries
      .filter((entry) => exclude === undefined || !exclude.has(entry))
      .toSorted();

    const directories = yield* Effect.forEach(candidates, (entry) =>
      fs.stat(path.join(dir, entry)).pipe(
        Effect.map((info) => (info.type === 'Directory' ? entry : undefined)),
        Effect.orElseSucceed(() => undefined),
      ),
    );

    const names = directories.filter((entry): entry is string => entry !== undefined);

    return yield* Effect.forEach(names, (name): Effect.Effect<RawEntry> =>
      fs.readFileString(path.join(dir, name, file)).pipe(
        Effect.map((raw) => ({ name, raw })),
        Effect.orElseSucceed(() => ({ name, raw: '' })),
      ),
    );
  });
