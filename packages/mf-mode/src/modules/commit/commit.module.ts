/**
 * The commit-message rule: montflow takes no `Co-authored-by:` trailers. The
 * Lefthook `commit-msg` hook and the `Commit messages` CI job both run it
 * through `scripts/commit-check.ts`.
 *
 * It imports only the shared rule from `../pr/pr.module.ts`, so CI runs the
 * script with bare bun and no install.
 */
import { CO_AUTHOR } from '../pr/pr.module.ts';

/** One offending line of a commit message, 1-based. */
export interface Finding {
  readonly line: number;
  readonly text: string;
}

/**
 * Git's scissors line, with any single comment character. `git commit -v`
 * appends the diff below it, and git drops everything from it on.
 */
const SCISSORS = /^\S -+ >8 -+$/;

/**
 * Every co-author trailer line in a commit message, up to the scissors line.
 * @param message - the full message, as git writes it to the message file
 * @returns the offending lines; empty when the message is clean
 */
export const coAuthorLines = (message: string): ReadonlyArray<Finding> => {
  const findings: Array<Finding> = [];
  const lines = message.split(/\r?\n/);

  for (const [index, text] of lines.entries()) {
    if (SCISSORS.test(text)) break;

    if (CO_AUTHOR.test(text)) findings.push({ line: index + 1, text });
  }

  return findings;
};

/**
 * The findings for one message as `<label>:<line>: <text>` lines.
 * @param label - the message file path or the commit's short sha
 * @param findings - from {@link coAuthorLines}
 */
export const render = (label: string, findings: ReadonlyArray<Finding>): string =>
  findings.map((finding) => `${label}:${finding.line}: ${finding.text}`).join('\n');
