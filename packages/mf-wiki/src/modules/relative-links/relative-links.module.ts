import { Effect, type PlatformError } from 'effect';
import type { Finding } from '../finding/index.js';
import * as Markdown from '../markdown/index.js';

/**
 * Check 2: every relative link in a page resolves to an existing file. `exists`
 * takes a repo-relative path and answers whether it exists.
 */
export const relativeLinks = Effect.fnUntraced(function* (input: {
  readonly file: string;
  readonly text: string;
  readonly exists: (path: string) => Effect.Effect<boolean, PlatformError.PlatformError>;
}) {
  const findings: Finding[] = [];

  for (const link of Markdown.links(Markdown.proseLines(input.text))) {
    const local = Markdown.localPath(link.target);

    if (local === undefined) continue;

    const resolved = Markdown.resolveFrom(input.file, local);

    if (!(yield* input.exists(resolved))) {
      findings.push({
        file: input.file,
        check: 'relative-links',
        message: `line ${link.line}: broken link "${link.target}" (${resolved} does not exist)`,
      });
    }
  }

  return findings;
});
