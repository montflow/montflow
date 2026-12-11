/** The command the root `postinstall` runs, through the repo's own `mf` script. */
export const SNATCH_COMMAND = 'bun run mf worktree snatch';

const SNATCH_PATTERN = /(^|[\s;&|])mf worktree snatch(\s|$)/;

/** True when a `postinstall` script already runs `mf worktree snatch`. */
export const runsSnatch = (script: string | undefined): boolean =>
  script !== undefined && SNATCH_PATTERN.test(script);

/**
 * The `postinstall` value with `mf worktree snatch` appended. An existing script keeps its
 * commands, and the snatch runs after them.
 * @param script - the current `postinstall`, if any
 * @param command - the hydration command to append
 * @returns the script that runs snatch
 */
export const withSnatch = (script: string | undefined, command = SNATCH_COMMAND): string => {
  if (runsSnatch(script)) return script ?? command;

  const current = script?.trim() ?? '';

  return current === '' ? command : `${current} && ${command}`;
};
