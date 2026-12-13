import { Context, Effect, FileSystem, Layer, Path, Schema } from 'effect';
import { CONFIG_FILE, readConfig, updateConfig } from '@montflow/cli';
import type * as Roles from '../../modules/roles/index.js';

/**
 * The repo's roles: the `mode.roles` key of the committed
 * `<root>/.agents/@montflow/config.json`, read and written through
 * `@montflow/cli`.
 */

export class StoreError extends Schema.TaggedError<StoreError>()('RolesStore.StoreError', {
  message: Schema.String,
}) {}

const fail = (cause: { readonly message: string }) => new StoreError({ message: cause.message });

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const platform = yield* Effect.context<FileSystem.FileSystem | Path.Path>();

  /**
   * Path of the config file the roles live in.
   * @param root - workspace root
   */
  const fileOf = (root: string): string => path.join(root, CONFIG_FILE);

  /**
   * The configured roles, or undefined when the config sets none.
   * @param root - workspace root
   */
  const read = Effect.fn('RolesStore.read')(function* (root: string) {
    const config = yield* readConfig(root).pipe(
      Effect.provideContext(platform),
      Effect.mapError(fail),
    );

    return config.mode?.roles;
  });

  /**
   * Replace the configured roles, keeping every other key of the config.
   * @param root - workspace root
   * @param roles - the verified roles
   */
  const write = Effect.fn('RolesStore.write')(function* (root: string, roles: Roles.Roles) {
    yield* updateConfig(root, (config) => ({ ...config, mode: { ...config.mode, roles } })).pipe(
      Effect.provideContext(platform),
      Effect.mapError(fail),
    );
  });

  /**
   * Read a profile's instructions from the installed profile store.
   * @param root - workspace root
   * @param name - profile name
   */
  const readProfile = Effect.fn('RolesStore.readProfile')(function* (root: string, name: string) {
    const file = path.join(root, '.agents', '@montflow', 'profiles', name, 'PROFILE.md');

    return yield* fs.readFileString(file).pipe(
      Effect.mapError(
        () =>
          new StoreError({
            message: `No profile '${name}' at ${file}. Run \`mf profiles doctor\` to install the shipped profiles.`,
          }),
      ),
    );
  });

  /**
   * Read a brief file.
   * @param file - path, absolute or relative to the working directory
   */
  const readBrief = Effect.fn('RolesStore.readBrief')(function* (file: string) {
    return yield* fs
      .readFileString(file)
      .pipe(Effect.mapError(() => new StoreError({ message: `Cannot read brief '${file}'.` })));
  });

  return { fileOf, read, write, readProfile, readBrief } as const;
});

export const Id = '@montflow/RolesStore';

export type Id = typeof Id;

export type Impl = Effect.Success<typeof make>;

export class RolesStore extends Context.Service<RolesStore, Impl>()(Id) {}

export const Default = Layer.effect(RolesStore, make);
