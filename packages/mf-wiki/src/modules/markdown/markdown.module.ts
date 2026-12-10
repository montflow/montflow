/** One line of a Markdown page, numbered from 1. */
export interface Line {
  readonly number: number;
  readonly text: string;
}

/** A link found in prose, with the line it sits on. */
export interface Link {
  readonly line: number;
  readonly target: string;
}

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;

const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/;

const HEADING = /^ {0,3}#{1,6}\s+(.+?)\s*#*\s*$/;

const INLINE_CODE = /`[^`]*`/g;

const INLINE_LINK = /\[[^\]]*\]\(\s*<?([^)\s>]*)>?(?:\s+"[^"]*")?\s*\)/g;

/** Lines outside fenced code blocks. Fence lines themselves are dropped. */
export const proseLines = (source: string): ReadonlyArray<Line> => {
  const lines: Line[] = [];
  let fence: string | undefined;

  source.split('\n').forEach((text, index) => {
    const number = index + 1;

    if (fence === undefined) {
      const open = FENCE_OPEN.exec(text);

      if (open?.[1] !== undefined) {
        fence = open[1];
      } else {
        lines.push({ number, text });
      }

      return;
    }

    const close = FENCE_CLOSE.exec(text);

    if (
      close?.[1] !== undefined &&
      close[1].charAt(0) === fence.charAt(0) &&
      close[1].length >= fence.length
    ) {
      fence = undefined;
    }
  });

  return lines;
};

/** Heading text of each ATX heading in prose, trimmed, with its line. */
export const headings = (
  lines: ReadonlyArray<Line>,
): ReadonlyArray<{ line: number; text: string }> =>
  lines.flatMap((line) => {
    const match = HEADING.exec(line.text);

    return match?.[1] === undefined ? [] : [{ line: line.number, text: match[1] }];
  });

/** Every inline link target in prose. Inline code spans are not links. */
export const links = (lines: ReadonlyArray<Line>): ReadonlyArray<Link> =>
  lines.flatMap((line) =>
    [...line.text.replace(INLINE_CODE, '').matchAll(INLINE_LINK)].flatMap((match) =>
      match[1] === undefined || match[1] === '' ? [] : [{ line: line.number, target: match[1] }],
    ),
  );

/**
 * The repo-relative path a link points at, or undefined when the link is not a
 * local file: `http:`, `https:`, `mailto:`, a pure `#anchor`, or empty. A
 * `#fragment` is stripped.
 */
export const localPath = (target: string): string | undefined => {
  if (/^(https?:|mailto:)/i.test(target) || target.startsWith('#')) return undefined;

  const path = target.split('#')[0] ?? '';

  return path === '' ? undefined : path;
};

/**
 * Collapse `.` and `..` segments. A `..` that climbs above the root is kept, so
 * the caller can see the path escapes the repo.
 */
const normalize = (segments: ReadonlyArray<string>): string => {
  const out: string[] = [];

  for (const segment of segments) {
    if (segment === '' || segment === '.') continue;

    const last = out.at(-1);

    if (segment === '..' && last !== undefined && last !== '..') {
      out.pop();
    } else {
      out.push(segment);
    }
  }

  return out.join('/');
};

/**
 * Resolve a local link to a repo-relative path. A relative link resolves from
 * the directory of the file that holds it; a leading `/` resolves from the repo root.
 */
export const resolveFrom = (file: string, path: string): string => {
  const rooted = path.startsWith('/');
  const base = rooted ? [] : file.split('/').slice(0, -1);

  return normalize([...base, ...(rooted ? path.slice(1) : path).split('/')]);
};
