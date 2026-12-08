import { Schema } from 'effect';

/** Agent and human renderers. Pure `data -> text`; no I/O. */

export type Scalar = string | number | boolean;

export type Status = 'ok' | 'fail' | 'warn' | 'info';

const GLYPHS = { ok: '✓', fail: '✗', warn: '⚠', info: '●' } satisfies Record<Status, string>;

/** Human-mode status icon. Agent output never calls this. */
export const glyph = (status: Status): string => GLYPHS[status];

const encodeValue = (value: Scalar): string => {
  const text = String(value);

  return /^[^\s"=]+$/.test(text)
    ? text
    : Schema.encodeSync(Schema.fromJsonString(Schema.String))(text);
};

/**
 * One record on one line: `key=value` pairs in the order given. A value with
 * spaces, quotes, `=`, or nothing in it is JSON-quoted, so the line stays one
 * line and splits back into the same pairs.
 * @param entries - `[field, value]` pairs in print order
 * @returns the record line, without a trailing newline
 */
export const record = (entries: ReadonlyArray<readonly [string, Scalar]>): string =>
  entries.map(([key, value]) => `${key}=${encodeValue(value)}`).join(' ');

/**
 * Cuts text to `width` characters, ending in `…` when it is cut.
 * @param text - the text to cut
 * @param width - the largest length allowed
 * @returns the text, or its cut form
 */
export const truncate = (text: string, width: number): string => {
  if (width <= 0) return '';

  if (text.length <= width) return text;

  if (width === 1) return '…';

  return `${text.slice(0, width - 1)}…`;
};

const MIN_COLUMN = 4;

/** Shrinks the widest column one character at a time until the total fits. */
const fit = (widths: ReadonlyArray<number>, available: number): Array<number> => {
  const next = [...widths];
  let total = next.reduce((sum, width) => sum + width, 0);

  while (total > available) {
    let widest = 0;

    for (let index = 1; index < next.length; index++) {
      if ((next[index] ?? 0) > (next[widest] ?? 0)) widest = index;
    }

    if ((next[widest] ?? 0) <= MIN_COLUMN) break;
    next[widest] = (next[widest] ?? 0) - 1;
    total -= 1;
  }

  return next;
};

/**
 * An aligned table. With `width`, the columns shrink and cells truncate so
 * every line fits that many characters.
 * @param headers - column headers
 * @param rows - cell text, one array per row
 * @param width - the terminal width to fit, or `undefined` for no limit
 * @returns header, rule, and rows, joined by newlines
 */
export const table = (
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
  width?: number,
): string => {
  const natural = headers.map((header, index) =>
    rows.reduce((max, row) => Math.max(max, (row[index] ?? '').length), header.length),
  );

  const gaps = 2 * Math.max(0, headers.length - 1);
  const widths = width === undefined ? natural : fit(natural, width - gaps);

  const line = (cells: ReadonlyArray<string>): string =>
    cells
      .map((cell, index) => {
        const column = widths[index] ?? 0;

        return truncate(cell, column).padEnd(column, ' ');
      })
      .join('  ')
      .trimEnd();

  return [
    line(headers),
    widths.map((column) => '-'.repeat(column)).join('  '),
    ...rows.map(line),
  ].join('\n');
};

/**
 * The closing line. Parts join with ` · `. A status adds its glyph in front.
 * @param parts - the count phrases, e.g. `['42 skills', '2 stale']`
 * @param status - optional status glyph (human mode)
 * @returns the summary line
 */
export const summary = (parts: ReadonlyArray<string>, status?: Status): string => {
  const body = parts.join(' · ');

  return status === undefined ? body : `${glyph(status)} ${body}`;
};

/**
 * A failure: the error, then one `fix:` line with the exact command to run
 * next. Agent output is plain text; human output adds the fail glyph.
 * @param message - what happened
 * @param fix - the exact next command
 * @param human - whether human mode is on
 * @returns the two lines, without a trailing newline
 */
export const failure = (message: string, fix: string, human: boolean): string =>
  human ? `${glyph('fail')} ${message}\nfix: ${fix}` : `error: ${message}\nfix: ${fix}`;
