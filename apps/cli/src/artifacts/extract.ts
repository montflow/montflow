/**
 * What counts as an `mf` invocation in an artifact:
 * - only text inside code: an inline code span or a line of a fenced block;
 *   prose outside code is never read
 * - `mf <domain>` must sit at a command position: the start of the code (after
 *   an optional `$ ` prompt), after a shell operator (`&&`, `||`, `;`, `|`,
 *   `(`, `$(`), or after `fix:`, optionally as `bun run mf ...`; `<domain>`
 *   must be a real domain id
 * - the command ends at a shell operator, a redirect, a ` #` comment, or the
 *   end of the code; a fenced line ending in `\` continues on the next line
 * - `[...]` optional parts are checked as if written; `[--a x|--b y]` and
 *   `valid|invalid` expand to one command per alternative; `...` or `…` ends
 *   the arguments
 * - `<...>` stays one token: a valid positional, never a flag value to check
 */
import { DOMAINS, type DomainId } from '../registry/domains.ts';

/** One `mf <domain> ...` command found in an artifact. */
export interface Invocation {
  readonly line: number;
  /** The command as written, from `mf` to where it ends. */
  readonly text: string;
  readonly domain: DomainId;
  /** The arguments after the domain, once per `a|b` alternative. */
  readonly variants: ReadonlyArray<ReadonlyArray<string>>;
}

const DOMAIN_PATTERN = DOMAINS.map((spec) => spec.id)
  .toSorted((left, right) => right.length - left.length)
  .join('|');

/** `mf <domain>` at a command position, captured from `mf` onward. */
const COMMAND_START = new RegExp(
  `(?:^\\s*(?:\\$\\s+)?|(?:&&|\\|\\||[;|(\`]|\\$\\(|fix:)\\s*)(?:bun\\s+run\\s+)?(mf\\s+(${DOMAIN_PATTERN})(?![\\w-]).*)$`,
  'u',
);

const FENCE = /^\s*(```|~~~)/u;

/** A Markdown code span: matching runs of backticks around the code. */
const INLINE_CODE = /(`+)(?!`)(.+?)(?<!`)\1(?!`)/gu;

const ELLIPSIS = new Set(['...', '…']);

const isDomainId = (value: string): value is DomainId => DOMAINS.some((spec) => spec.id === value);

/** True when a token is a placeholder or a shell expansion, not a literal value. */
export const isPlaceholder = (token: string): boolean => /<[^>]+>|\$\{|\$\(|^\$\w/u.test(token);

interface Scan {
  readonly tokens: ReadonlyArray<string>;
  /** Index of the first character after the command. */
  readonly end: number;
}

/**
 * Splits one command into shell words and stops where the command ends.
 * @param source - the text from `mf` onward
 * @returns the words and where the command ended
 */
const scanWords = (source: string): Scan => {
  const tokens: Array<string> = [];
  let current = '';
  let started = false;
  let quote: string | undefined;
  let angle = 0;
  let bracket = 0;

  const flush = () => {
    if (started) tokens.push(current);
    current = '';
    started = false;
  };

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index] ?? '';
    const next = source[index + 1] ?? '';

    if (quote !== undefined) {
      if (char === quote) quote = undefined;
      else current += char;

      continue;
    }

    const nested = angle > 0 || bracket > 0;

    if (char === '"' || char === "'") {
      quote = char;
      started = true;
    } else if (char === '<') {
      angle += 1;
      current += char;
      started = true;
    } else if (char === '>' && angle > 0) {
      angle -= 1;
      current += char;
    } else if (char === '[') {
      bracket += 1;
    } else if (char === ']') {
      bracket = Math.max(0, bracket - 1);
      flush();
    } else if (/\s/u.test(char) && angle === 0) {
      flush();
    } else if (!nested && (char === '>' || char === ';' || char === ')' || char === '`')) {
      // `2>` is a redirect, not an argument.
      if (char === '>' && /^\d$/u.test(current)) started = false;
      flush();

      return { tokens, end: index };
    } else if (!nested && (char === '|' || (char === '&' && next === '&'))) {
      flush();

      return { tokens, end: index };
    } else if (!nested && char === '#' && !started) {
      return { tokens, end: index };
    } else {
      current += char;
      started = true;
    }
  }

  flush();

  return { tokens, end: source.length };
};

/** Drops everything from an ellipsis on, and a trailing `...` on the last word. */
const untilEllipsis = (tokens: ReadonlyArray<string>): ReadonlyArray<string> => {
  const stop = tokens.findIndex((token) => ELLIPSIS.has(token));
  const kept = stop === -1 ? tokens : tokens.slice(0, stop);

  return kept.map((token) => (isPlaceholder(token) ? token : token.replace(/(?:\.\.\.|…)$/u, '')));
};

/**
 * Splits a bracket group's content at each top-level `|` that starts a flag:
 * `--body <b>|--body-file <f>` is two alternatives, `--status a|b` is one.
 */
const splitFlagAlternatives = (inner: string): ReadonlyArray<string> => {
  const options: Array<string> = [];
  let angle = 0;
  let start = 0;

  for (let index = 0; index < inner.length; index += 1) {
    const char = inner[index];

    if (char === '<') angle += 1;
    else if (char === '>') angle = Math.max(0, angle - 1);
    else if (char === '|' && angle === 0 && /^\s*-/u.test(inner.slice(index + 1))) {
      options.push(inner.slice(start, index));
      start = index + 1;
    }
  }

  return [...options, inner.slice(start)];
};

/**
 * One command per alternative of each `[...]` group; the brackets go away.
 * @param source - one command, from `mf` to its end
 * @returns the command once per combination of group alternatives
 */
const expandGroups = (source: string): ReadonlyArray<string> => {
  const open = source.indexOf('[');

  if (open === -1) return [source];

  let depth = 0;
  let close = -1;

  for (let index = open; index < source.length && close === -1; index += 1) {
    if (source[index] === '[') depth += 1;
    else if (source[index] === ']') {
      depth -= 1;

      if (depth === 0) close = index;
    }
  }

  if (close === -1) return expandGroups(`${source.slice(0, open)} ${source.slice(open + 1)}`);

  const head = source.slice(0, open);
  const tail = source.slice(close + 1);

  return splitFlagAlternatives(source.slice(open + 1, close)).flatMap((option) =>
    expandGroups(`${head} ${option} ${tail}`),
  );
};

/** One argument list per `a|b` value alternative. A placeholder never splits. */
const expandValues = (tokens: ReadonlyArray<string>): ReadonlyArray<ReadonlyArray<string>> =>
  tokens.reduce<ReadonlyArray<ReadonlyArray<string>>>(
    (variants, token) => {
      const options =
        token.includes('|') && !isPlaceholder(token)
          ? token.split('|').filter((option) => option !== '')
          : [token];

      return variants.flatMap((variant) => options.map((option) => [...variant, option]));
    },
    [[]],
  );

/**
 * Every `mf <domain>` command in one piece of code.
 * @param code - an inline code span or one fenced line
 * @param line - the 1-based line the code sits on
 * @returns the invocations, left to right
 */
const fromCode = (code: string, line: number): ReadonlyArray<Invocation> => {
  const found: Array<Invocation> = [];
  // `\|` is a pipe escaped for a Markdown table cell.
  let rest = code.replaceAll('\\|', '|');

  while (rest !== '') {
    const match = COMMAND_START.exec(rest);
    const source = match?.[1];
    const domain = match?.[2];

    if (source === undefined || domain === undefined || !isDomainId(domain)) break;

    const scan = scanWords(source);
    const text = source.slice(0, scan.end).trim();

    const variants = expandGroups(text).flatMap((command) =>
      expandValues(untilEllipsis(scanWords(command).tokens.slice(2))),
    );

    found.push({ line, text, domain, variants });

    rest = source.slice(Math.max(scan.end, 1));
  }

  return found;
};

/**
 * Every `mf <domain>` command written in a document's code: inline spans and
 * fenced blocks. See the rule at the top of this file.
 * @param text - the whole document
 * @returns the invocations, in document order
 */
export const extractInvocations = (text: string): ReadonlyArray<Invocation> => {
  const lines = text.split('\n');
  const found: Array<Invocation> = [];
  let fence: string | undefined;

  for (let index = 0; index < lines.length; index += 1) {
    const line = index + 1;
    let content = lines[index] ?? '';
    const marker = FENCE.exec(content)?.[1];

    if (marker !== undefined && (fence === undefined || fence === marker)) {
      fence = fence === undefined ? marker : undefined;
    } else if (fence === undefined) {
      for (const span of content.matchAll(INLINE_CODE))
        found.push(...fromCode((span[2] ?? '').trim(), line));
    } else {
      // A fenced line ending in `\` continues on the next line.
      while (content.endsWith('\\') && index + 1 < lines.length) {
        index += 1;
        content = `${content.slice(0, -1)} ${lines[index] ?? ''}`;
      }

      found.push(...fromCode(content, line));
    }
  }

  return found;
};
