import { Effect, FileSystem, Path, Schema } from 'effect';
import { NodeServices } from '@effect/platform-node';
import type { TuiPlugin } from '@montflow/opencode';
import { registerPicker } from '@montflow/opencode/tui';
import { ID, COMMAND_NAME } from './server.js';

/** Profiles directory segments. */
const PROFILES_DIR = ['.agents', '@montflow', 'profiles'] as const;

/** The profiles directory could not be read; the picker lists nothing. */
class ProfilesDirUnreadable extends Schema.TaggedError<ProfilesDirUnreadable>()(
  'Tui.ProfilesDirUnreadable',
  { cause: Schema.Unknown },
) {}

/**
 * Whether `target` is a real directory, not a symlink. Matches the
 * `Dirent.isDirectory()` check this replaces: a symlink (readLink succeeds)
 * is never listed, and a failed stat counts as not a directory.
 */
const isRealDirectory = (fs: FileSystem.FileSystem, target: string): Effect.Effect<boolean> =>
  fs.readLink(target).pipe(
    Effect.as(false),
    Effect.catch(() =>
      fs.stat(target).pipe(
        Effect.map((info) => info.type === 'Directory'),
        Effect.orElseSucceed(() => false),
      ),
    ),
  );

const loadProfiles = (
  directory: string,
): Effect.Effect<ReadonlyArray<string>, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = path.join(directory, ...PROFILES_DIR);

    const entries = yield* fs.readDirectory(root).pipe(
      Effect.mapError((cause) => new ProfilesDirUnreadable({ cause })),
      Effect.orElseSucceed(() => []),
    );

    const profiles: string[] = [];

    for (const entry of entries) {
      if (yield* isRealDirectory(fs, path.join(root, entry))) {
        profiles.push(entry);
      }
    }

    return profiles.toSorted();
  });

export default {
  id: ID,
  setup: (context: any) => {
    registerPicker(context, {
      commandName: COMMAND_NAME,
      title: 'Profiles',
      description: 'Pick a profile',
      group: 'Profiles',
      loadItems: (directory: string) =>
        loadProfiles(directory).pipe(Effect.provide(NodeServices.layer), Effect.runPromise),
      formatItem: (profile: string) => ({
        title: profile,
        value: profile,
      }),
      getInsertText: (profile: string) => profile,
      forwardNonListToServer: true,
    });

    return () => {};
  },
} satisfies TuiPlugin;
