import type { Finding } from '../finding/index.js';
import * as Markdown from '../markdown/index.js';

/**
 * Check 1: `index.md` links to every other page in its wiki. A page counts as
 * linked when some local link in the index resolves to its path.
 */
export const indexLinks = (input: {
  readonly indexFile: string;
  readonly indexText: string;
  readonly pages: ReadonlyArray<string>;
}): ReadonlyArray<Finding> => {
  const linked = new Set(
    Markdown.links(Markdown.proseLines(input.indexText)).flatMap((link) => {
      const path = Markdown.localPath(link.target);

      return path === undefined ? [] : [Markdown.resolveFrom(input.indexFile, path)];
    }),
  );

  return input.pages
    .filter((page) => !linked.has(page))
    .map((page) => ({
      file: input.indexFile,
      check: 'index-links',
      message: `does not link to ${page}`,
    }));
};
