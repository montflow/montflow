interface Entry {
  readonly path: string;
  readonly bare: boolean;
}

const entriesOf = (porcelain: string): ReadonlyArray<Entry> =>
  porcelain
    .split(/\n\s*\n/)
    .map((block) => block.split('\n'))
    .flatMap((lines) => {
      const header = lines.find((line) => line.startsWith('worktree '));

      if (header === undefined) return [];

      return [{ path: header.slice('worktree '.length), bare: lines.includes('bare') }];
    });

/**
 * The main worktree's path from `git worktree list --porcelain`.
 *
 * Bare layout (`<root>/.bare` plus worktrees): the main worktree is `<root>/main`, when git lists
 * it. Git does not mark any linked worktree as main there. Plain checkout: the first non-bare entry,
 * which git always lists first.
 * @param porcelain - the command's stdout
 * @returns the main worktree's absolute path, or undefined when none is listed
 */
export const mainWorktree = (porcelain: string): string | undefined => {
  const entries = entriesOf(porcelain);
  const bare = entries.find((entry) => entry.bare);

  if (bare !== undefined) {
    const slash = bare.path.lastIndexOf('/');
    const root = slash === -1 ? '' : bare.path.slice(0, slash);
    const candidate = `${root}/main`;

    if (entries.some((entry) => !entry.bare && entry.path === candidate)) return candidate;
  }

  return entries.find((entry) => !entry.bare)?.path;
};
