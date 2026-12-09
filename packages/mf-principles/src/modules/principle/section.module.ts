const HEADING = /^(#{1,6})\s+(.+?)\s*$/;

const FENCE = /^\s*(```|~~~)/;

/**
 * One heading section of a Markdown body: the heading line and everything under
 * it, through any deeper headings, ending before the next heading of the same
 * or a higher level. Headings inside fenced code are not headings. Matching is
 * case-insensitive on the heading text, trimmed, without the `#` marks.
 * @param body - markdown body, frontmatter already stripped
 * @param heading - heading text to find, e.g. `Rules`
 * @returns the section, trailing blank lines trimmed, or undefined when no heading matches
 */
export const sectionOf = (body: string, heading: string): string | undefined => {
  const lines = body.split(/\r?\n/);
  const wanted = heading.trim().toLowerCase();
  let fenced = false;
  let start = -1;
  let level = 0;

  for (let at = 0; at < lines.length; at++) {
    const line = lines[at] ?? '';

    if (FENCE.test(line)) {
      fenced = !fenced;
      continue;
    }

    const match = fenced ? null : HEADING.exec(line);

    if (match === null) continue;

    const [, marks = '', text = ''] = match;

    if (start === -1) {
      if (text.trim().toLowerCase() === wanted) {
        start = at;
        level = marks.length;
      }
    } else if (marks.length <= level) {
      return lines.slice(start, at).join('\n').trimEnd();
    }
  }

  return start === -1 ? undefined : lines.slice(start).join('\n').trimEnd();
};
