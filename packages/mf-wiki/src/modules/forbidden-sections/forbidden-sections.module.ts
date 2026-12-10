import type { Finding } from '../finding/index.js';
import * as Markdown from '../markdown/index.js';

/** Headings the wiki contributing skill forbids (`.agents/skills/contributing-to-wiki`, section 3). */
const FORBIDDEN_HEADINGS: ReadonlyArray<RegExp> = [
  /^decisions?( log)?$/i,
  /^roadmap$/i,
  /^next steps$/i,
  /^work remaining$/i,
  /^authors?$/i,
  /^changelog$/i,
  /^asking the reviewer$/i,
  /^to be addressed$/i,
];

/** Prose notes the skill forbids, matched anywhere outside a code fence. */
const FORBIDDEN_NOTES: ReadonlyArray<RegExp> = [/this page will be updated/i];

/**
 * Check 3: a page carries no forbidden section or planning note. Headings and
 * notes inside fenced code blocks are examples, not sections, and are ignored.
 */
export const forbiddenSections = (input: {
  readonly file: string;
  readonly text: string;
}): ReadonlyArray<Finding> => {
  const lines = Markdown.proseLines(input.text);

  const headingFindings = Markdown.headings(lines)
    .filter((heading) => FORBIDDEN_HEADINGS.some((pattern) => pattern.test(heading.text)))
    .map((heading): Finding => ({
      file: input.file,
      check: 'forbidden-sections',
      message: `line ${heading.line}: forbidden heading "${heading.text}"`,
    }));

  const noteFindings = lines
    .filter((line) => FORBIDDEN_NOTES.some((pattern) => pattern.test(line.text)))
    .map((line): Finding => ({
      file: input.file,
      check: 'forbidden-sections',
      message: `line ${line.number}: forbidden planning note`,
    }));

  return [...headingFindings, ...noteFindings];
};
