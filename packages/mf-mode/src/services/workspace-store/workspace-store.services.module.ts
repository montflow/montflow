import { Context, Effect, FileSystem, Layer, Path, Schema } from 'effect';
import * as Workspace from '../../modules/workspace/index.js';

/**
 * Config store for workspace and issue-tracker providers:
 * - Global default: `$MF_MODE_WORKSPACE_CONFIG`, or `$XDG_CONFIG_HOME/montflow/workspace.json`,
 *   or `$HOME/.config/montflow/workspace.json`.
 * - Repo override: `<root>/.agents/@montflow/mode/workspace.json` (git-ignored).
 */

export class StoreError extends Schema.TaggedError<StoreError>()('WorkspaceStore.StoreError', {
  message: Schema.String,
}) {}

export type Raw = { readonly exists: false } | { readonly exists: true; readonly raw: string };

const ABSENT: Raw = { exists: false };
const present = (raw: string): Raw => ({ exists: true, raw });

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const repoDirOf = (root: string): string => path.join(root, ...Workspace.REPO_STORE_DIR);

  const repoFileOf = (root: string): string => path.join(repoDirOf(root), Workspace.FILE);

  const globalFileOf = (env: Readonly<Record<string, string | undefined>>): string | undefined => {
    const explicit = env[Workspace.GLOBAL_CONFIG_ENV];
    if (explicit !== undefined && explicit.trim().length > 0) return path.resolve(explicit);
    const xdg = env['XDG_CONFIG_HOME'];
    if (xdg !== undefined && xdg.trim().length > 0) {
      return path.join(xdg, ...Workspace.GLOBAL_CONFIG_SUBDIR, Workspace.FILE);
    }
    const home = env['HOME'];
    if (home !== undefined && home.trim().length > 0) {
      return path.join(home, '.config', ...Workspace.GLOBAL_CONFIG_SUBDIR, Workspace.FILE);
    }
    return undefined;
  };

  /** Local Herdr desktop app socket (`$HERDR_APP_HOME/herdr-app.sock` or `~/.config/herdr-app/herdr-app.sock`). */
  const herdrAppSocketOf = (
    env: Readonly<Record<string, string | undefined>>,
  ): string | undefined => {
    const appHome = env['HERDR_APP_HOME'];
    if (appHome !== undefined && appHome.trim().length > 0) {
      return path.join(appHome, 'herdr-app.sock');
    }
    const home = env['HOME'];
    if (home !== undefined && home.trim().length > 0) {
      return path.join(home, '.config', 'herdr-app', 'herdr-app.sock');
    }
    return undefined;
  };

  /** Expand `~/...` and resolve relative paths against `fromFile`'s directory. */
  const resolveRelative = (
    spec: string,
    fromFile: string,
    env: Readonly<Record<string, string | undefined>>,
  ): string => {
    if (spec.startsWith('~/')) {
      const home = env['HOME'] ?? '';
      return home.length > 0 ? path.join(home, spec.slice(2)) : path.resolve(spec);
    }
    if (path.isAbsolute(spec)) return path.normalize(spec);
    return path.resolve(path.dirname(fromFile), spec);
  };

  const exists = (file: string): Effect.Effect<boolean> =>
    fs.exists(file).pipe(Effect.orElseSucceed(() => false));

  const readFile = Effect.fn('WorkspaceStore.readFile')(function* (file: string) {
    const ok = yield* exists(file);
    if (!ok) return ABSENT;
    const raw = yield* fs
      .readFileString(file)
      .pipe(
        Effect.mapError(
          (cause) => new StoreError({ message: `Cannot read '${file}': ${cause.message}` }),
        ),
      );
    return present(raw);
  });

  const writeRepo = Effect.fn('WorkspaceStore.writeRepo')(function* (
    root: string,
    file: Workspace.WorkspaceConfigFile,
  ) {
    const dir = repoDirOf(root);
    const fail = (cause: { readonly message: string }) =>
      new StoreError({ message: `Cannot write '${dir}': ${cause.message}` });
    yield* fs.makeDirectory(dir, { recursive: true }).pipe(Effect.mapError(fail));
    yield* fs.writeFileString(path.join(dir, '.gitignore'), '*\n').pipe(Effect.mapError(fail));
    yield* fs.writeFileString(repoFileOf(root), Workspace.encode(file)).pipe(Effect.mapError(fail));
  });

  return {
    repoFileOf,
    globalFileOf,
    herdrAppSocketOf,
    resolveRelative,
    exists,
    readFile,
    writeRepo,
  } as const;
});

export const Id = '@montflow/WorkspaceStore';
export type Id = typeof Id;

export type Impl = Effect.Success<typeof make>;

export class WorkspaceStore extends Context.Service<WorkspaceStore, Impl>()(Id) {}

export const Default = Layer.effect(WorkspaceStore, make);
