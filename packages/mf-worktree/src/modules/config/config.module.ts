import { Effect, Schema } from 'effect';

/** Committed, repo-declared worktree config. Read from the worktree that snatches. */
export const CONFIG_FILE = '.agents/@montflow/worktree.json';

/** Git-ignored local config every worktree needs, copied from the main worktree. */
export const BUILT_IN_COPY: ReadonlyArray<string> = [
  '.agents/@montflow/mode/roles.json',
  '.agents/@montflow/mode/workspace.json',
];

/** Directories never walked when a glob is expanded. Build output and dependencies are never copied. */
export const SKIP_DIRS: ReadonlySet<string> = new Set([
  '.git',
  '.bare',
  'node_modules',
  'dist',
  'build',
  'output',
  'coverage',
  '.next',
  '.turbo',
]);

/**
 * `copy` lists git-ignored files or globs to copy from the main worktree. `setup` lists
 * argv arrays run in the new worktree after the copy, each must exit 0.
 */
export const WorktreeConfig = Schema.Struct({
  copy: Schema.optionalKey(Schema.Array(Schema.String)),
  setup: Schema.optionalKey(Schema.Array(Schema.Array(Schema.String))),
});

export type WorktreeConfig = typeof WorktreeConfig.Type;

/**
 * Why a declared path cannot be used, or `undefined` when it is a safe worktree-relative path.
 * @param entry - the path or glob as written in `copy`
 * @returns a short reason, or undefined when the entry is safe
 */
export const pathProblem = (entry: string): string | undefined => {
  const segments = entry.split('/');

  if (entry.trim() === '') return 'empty path';

  if (entry.startsWith('/') || /^[A-Za-z]:/.test(entry)) return 'absolute path';

  if (segments.includes('..')) return 'path escapes the worktree';

  if (segments.includes('.git')) return 'git internals are never copied';

  return undefined;
};

/**
 * Decode and validate the committed config. Every `copy` entry must be a safe relative path and
 * every `setup` entry a non-empty argv.
 * @param raw - the file's JSON text
 * @returns the validated config, or a message naming the first problem
 */
export const parseConfig = (raw: string): Effect.Effect<WorktreeConfig, string> =>
  Schema.decodeUnknownEffect(Schema.fromJsonString(WorktreeConfig))(raw).pipe(
    Effect.mapError((error) => error.message),
    Effect.flatMap((config) => {
      const badCopy = (config.copy ?? []).map((entry) => [entry, pathProblem(entry)] as const);
      const bad = badCopy.find(([, problem]) => problem !== undefined);

      if (bad !== undefined) return Effect.fail(`copy entry "${bad[0]}": ${bad[1]}`);

      const emptyStep = (config.setup ?? []).findIndex((argv) => argv.length === 0);

      if (emptyStep !== -1) return Effect.fail(`setup step ${emptyStep} is an empty argv`);

      return Effect.succeed(config);
    }),
  );
