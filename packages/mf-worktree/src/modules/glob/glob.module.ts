/** True when a declared entry is a glob (`*` or `?`) rather than a literal path. */
export const isGlob = (entry: string): boolean => /[*?]/.test(entry);

/**
 * Compile a worktree-relative glob. `*` and `?` stay within one path segment, `**` spans segments,
 * and every other character matches itself.
 * @param glob - the declared glob, e.g. `.env.*` or `apps/*\/.env`
 * @returns an anchored regular expression over `/`-separated relative paths
 */
export const globToRegExp = (glob: string): RegExp => {
  let source = '';

  for (let index = 0; index < glob.length; index += 1) {
    const char = glob.charAt(index);

    if (char === '*' && glob.charAt(index + 1) === '*') {
      if (glob.charAt(index + 2) === '/') {
        source += '(?:.*/)?';
        index += 2;
      } else {
        source += '.*';
        index += 1;
      }
    } else if (char === '*') {
      source += '[^/]*';
    } else if (char === '?') {
      source += '[^/]';
    } else {
      source += char.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    }
  }

  return new RegExp(`^${source}$`);
};
