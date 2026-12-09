const FENCE = /^\s*(```|~~~)/;

/** One line of a Markdown body and whether it belongs to a fenced code block. */
export interface MarkdownLine {
  readonly text: string;
  /** True for a fence line and for every line between a fence pair. */
  readonly fenced: boolean;
}

/**
 * Split a Markdown body into lines, flagging fenced code. A line opening with
 * ``` or ~~~ (after optional indent) toggles the block; the fence line itself
 * counts as fenced. An unterminated fence stays open to the end of the body.
 * @param body - markdown text, any frontmatter already stripped
 * @returns every line in order, with its fenced flag
 */
export const linesOf = (body: string): ReadonlyArray<MarkdownLine> => {
  let fenced = false;

  return body.split(/\r?\n/).map((text) => {
    if (FENCE.test(text)) {
      fenced = !fenced;

      return { text, fenced: true };
    }

    return { text, fenced };
  });
};
