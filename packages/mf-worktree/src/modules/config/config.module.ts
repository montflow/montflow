import { WorktreeConfig } from '@montflow/cli';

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

export { WorktreeConfig };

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
 * The first unsafe `copy` entry of the config's `worktree` slice.
 * @param config - the decoded slice
 * @returns the entry and why it is unsafe, or undefined when every entry is safe
 */
export const copyProblem = (config: WorktreeConfig): string | undefined => {
  for (const entry of config.copy ?? []) {
    const problem = pathProblem(entry);

    if (problem !== undefined) return `copy entry "${entry}": ${problem}`;
  }

  return undefined;
};
