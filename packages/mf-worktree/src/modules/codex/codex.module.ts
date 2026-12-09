/** The table Codex reads folder trust from in `~/.codex/config.toml`, for one project path. */
const tableFor = (top: string): string => `[projects."${top}"]`;

/**
 * Codex's config text with a trusted table for `top` appended. Returns undefined when the table is
 * already present, so a second snatch leaves the file untouched.
 * @param text - the current `~/.codex/config.toml` text
 * @param top - the worktree's absolute path
 * @returns the new text, or undefined when the worktree is already trusted
 */
export const withCodexTrust = (text: string, top: string): string | undefined => {
  if (text.includes(tableFor(top))) return undefined;

  const separator = text === '' || text.endsWith('\n') ? '' : '\n';

  return `${text}${separator}\n${tableFor(top)}\ntrust_level = "trusted"\n`;
};
