import { Data } from 'effect';
import type { PackageManager } from '../packages/engines.ts';

const OPEN = '<!-- montflow setup -->';

const CLOSE = '<!-- /montflow setup -->';

/** A flake.nix that defines an `mf` command for the dev shell. */
export const FLAKE_MF = /writeShellScriptBin\s+"mf"|writeShellApplication\s*\{[^}]*name\s*=\s*"mf"/;

/** How agents run mf in this repo: the flake's `mf`, or the pinned CLI through the package manager. */
export const invocationOf = (flake: string | undefined, pm: PackageManager) => {
  if (flake !== undefined && FLAKE_MF.test(flake)) return 'mf';

  return pm === 'bun' ? 'bun run mf' : 'npm exec -- mf';
};

export const ruleLine = (invocation: string) =>
  `Use \`${invocation}\` for all Montflow artifact operations. Discover with \`${invocation} <domain> list\` and read with \`${invocation} <domain> show <name>\`.`;

/** The marker-delimited AGENTS.md section, without a trailing newline. */
export const ruleBlock = (invocation: string) =>
  [OPEN, '## Montflow', '', ruleLine(invocation), CLOSE].join('\n');

export type Rule = Data.TaggedEnum<{
  current: {};
  missing: { readonly text: string };
  stale: { readonly text: string };
  unclosed: { readonly reason: string };
}>;

export const Rule = Data.taggedEnum<Rule>();

/**
 * Where AGENTS.md stands against `block`, with the text that brings it current.
 * A stale section is replaced in place; everything around it keeps its bytes.
 */
export const reconcile = (before: string | undefined, block: string): Rule => {
  const text = before ?? '';
  const start = text.indexOf(OPEN);

  if (start === -1) {
    if (text === '') return Rule.missing({ text: `${block}\n` });

    return Rule.missing({ text: `${text}${text.endsWith('\n') ? '\n' : '\n\n'}${block}\n` });
  }

  const close = text.indexOf(CLOSE, start);

  if (close === -1)
    return Rule.unclosed({
      reason: `AGENTS.md has ${OPEN} without ${CLOSE}. Add the closing marker or delete the opening one, then rerun setup.`,
    });

  const end = close + CLOSE.length;

  if (text.slice(start, end) === block) return Rule.current();

  return Rule.stale({ text: `${text.slice(0, start)}${block}${text.slice(end)}` });
};
