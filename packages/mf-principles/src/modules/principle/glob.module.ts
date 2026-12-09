/**
 * True when a whole principle name matches a glob. `*` matches any run of
 * characters, including none; `?` matches exactly one. Every other character
 * is literal and case-sensitive.
 * @param pattern - glob such as `ship*` or `?eta`
 * @param name - principle slug to test
 * @returns true when the whole name matches
 */
export const matchesGlob = (pattern: string, name: string): boolean => {
  const source = pattern.replace(/[*?]|[.+^${}()|[\]\\]/g, (char) => {
    if (char === '*') return '.*';

    if (char === '?') return '.';

    return `\\${char}`;
  });

  return new RegExp(`^${source}$`).test(name);
};
