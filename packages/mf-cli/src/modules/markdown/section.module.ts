import { linesOf, type MarkdownLine } from './markdown.module.js';

const HEADING = /^(#{1,6})\s+(.+?)\s*$/;

const textOf = (lines: ReadonlyArray<MarkdownLine>): string =>
  lines
    .map((line) => line.text)
    .join('\n')
    .trimEnd();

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
  const lines = linesOf(body);
  const wanted = heading.trim().toLowerCase();
  let start = -1;
  let level = 0;

  for (let at = 0; at < lines.length; at++) {
    const line = lines[at];

    const match = line === undefined || line.fenced ? null : HEADING.exec(line.text);

    if (match === null) continue;

    const [, marks = '', text = ''] = match;

    if (start === -1) {
      if (text.trim().toLowerCase() === wanted) {
        start = at;
        level = marks.length;
      }
    } else if (marks.length <= level) {
      return textOf(lines.slice(start, at));
    }
  }

  return start === -1 ? undefined : textOf(lines.slice(start));
};
