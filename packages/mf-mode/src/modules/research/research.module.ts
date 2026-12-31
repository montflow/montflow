/**
 * The research report contract and its pure checker: required `##` sections,
 * line caps per mode, placeholders, cited sources, claim and conflict ledgers,
 * and local links. Every finding is an error.
 *
 * It reads no files: the CLI engine reads the report and ledgers and passes
 * their text here.
 */

export const MODES = ['light', 'deep'] as const;

export type Mode = (typeof MODES)[number];

export const LINE_CAPS = { light: 120, deep: 250 } as const;

export const CLAIM_LABELS = ['measured', 'inferred', 'guess'] as const;

export const CONFLICT_STATUSES = [
  'open',
  'resolved by primary source',
  'resolved by new evidence',
  'retracted',
  'out of scope',
] as const;

export interface Finding {
  readonly rule: string;
  readonly path: string;
  readonly message: string;
  readonly fix: string;
}

export interface CheckResult {
  readonly findings: ReadonlyArray<Finding>;
  readonly errors: number;
  readonly lines: number;
  readonly limit: number;
  readonly reportPath: string;
  readonly checked: ReadonlyArray<string>;
}

export interface Link {
  readonly target: string;
  readonly line: number;
}

export interface CheckInput {
  readonly mode: Mode;
  readonly reportPath: string;
  readonly report?: string | undefined;
  readonly plan?: string | undefined;
  readonly sources?: string | undefined;
  readonly claims?: string | undefined;
  readonly conflicts?: string | undefined;
  readonly queries?: string | undefined;
  readonly existingLinks?: ReadonlySet<string> | undefined;
}

interface Requirement {
  readonly heading: string;
  readonly matches: (normalized: string) => boolean;
}

const REQUIREMENTS: ReadonlyArray<Requirement> = [
  {
    heading: 'Answer and executive summary',
    matches: (text) => text.includes('answer') || text.includes('executive summary'),
  },
  {
    heading: 'Method and scope',
    matches: (text) => text.includes('method') || text.includes('scope'),
  },
  { heading: 'Findings by topic', matches: (text) => text.includes('finding') },
  {
    heading: 'Diagrams and tables',
    matches: (text) => text.includes('diagram') || text.includes('table'),
  },
  {
    heading: 'What to spot-check',
    matches: (text) => text.includes('spot-check') || text.includes('spot check'),
  },
  { heading: 'Assumptions', matches: (text) => text.includes('assumption') },
  { heading: 'Confidence', matches: (text) => text.includes('confidence') },
  { heading: 'Conflicts', matches: (text) => text.includes('conflict') },
  {
    heading: 'Open questions and gaps',
    matches: (text) => text.includes('gap') || text.includes('open question'),
  },
  { heading: 'Sources', matches: (text) => text.includes('source') },
  {
    heading: 'Experiment artifacts and paths',
    matches: (text) => text.includes('experiment') || text.includes('artifact'),
  },
  { heading: 'Glossary', matches: (text) => text.includes('glossary') },
];

interface Line {
  readonly raw: string;
  readonly fenced: boolean;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;

const H2 = /^ {0,3}##[ \t]+(.+?)(?:[ \t]+#+)?[ \t]*$/;

const PLACEHOLDER_TOKEN = /\b(?:TODO|TBD|FIXME)\b/;

const PLACEHOLDER_WORD = /\bplaceholder\b/i;

const CITE_TOKEN = /^[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)*$/;

const HAS_DIGIT = /\d/;

const SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:/;

const SEPARATOR_CELL = /^:?-+:?$/;

const scan = (markdown: string): ReadonlyArray<Line> => {
  const lines: Array<Line> = [];
  let fence: string | undefined;

  for (const raw of markdown.split(/\r?\n/)) {
    const marker = FENCE.exec(raw)?.[1];

    if (fence !== undefined) {
      const closes =
        marker !== undefined &&
        marker.charAt(0) === fence.charAt(0) &&
        marker.length >= fence.length &&
        raw.trim() === marker;

      if (closes) fence = undefined;
      lines.push({ raw, fenced: true });
      continue;
    }

    if (marker !== undefined) {
      fence = marker;
      lines.push({ raw, fenced: true });
      continue;
    }

    lines.push({ raw, fenced: false });
  }

  return lines;
};

const finding = (rule: string, path: string, message: string, fix: string): Finding => ({
  rule,
  path,
  message,
  fix,
});

const normalizeHeading = (title: string): string =>
  title
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/^[^a-z]+/, '');

const ledgerPath = (reportPath: string, name: string): string => {
  const slash = reportPath.lastIndexOf('/');

  return slash === -1 ? name : `${reportPath.slice(0, slash + 1)}${name}`;
};

const headingFindings = (
  lines: ReadonlyArray<Line>,
  reportPath: string,
): ReadonlyArray<Finding> => {
  const titles = lines.flatMap((line) => {
    if (line.fenced) return [];
    const match = H2.exec(line.raw);

    return match === null ? [] : [normalizeHeading(match[1] ?? '')];
  });

  return REQUIREMENTS.flatMap((requirement) =>
    titles.some((title) => requirement.matches(title))
      ? []
      : [
          finding(
            'missing-heading',
            reportPath,
            `The report has no heading for ${requirement.heading}.`,
            `Add a \`## ${requirement.heading}\` section.`,
          ),
        ],
  );
};

const lineCapFinding = (
  count: number,
  mode: Mode,
  limit: number,
  reportPath: string,
): ReadonlyArray<Finding> =>
  count > limit
    ? [
        finding(
          'line-cap',
          reportPath,
          `The report has ${count} lines, over the ${mode} cap of ${limit}.`,
          `Cut the report to ${limit} lines or move detail into linked files.`,
        ),
      ]
    : [];

const markerOf = (line: string): string | undefined => {
  const token = PLACEHOLDER_TOKEN.exec(line)?.[0];

  if (token !== undefined) return token;

  return PLACEHOLDER_WORD.exec(line)?.[0];
};

const placeholderFindings = (displayPath: string, content: string): ReadonlyArray<Finding> =>
  content.split(/\r?\n/).flatMap((line, index) => {
    const marker = markerOf(line);

    return marker === undefined
      ? []
      : [
          finding(
            'placeholder',
            `${displayPath}:${index + 1}`,
            `The ${marker} marker is left in ${displayPath}.`,
            `Replace or remove the ${marker} marker in ${displayPath}.`,
          ),
        ];
  });

interface Tsv {
  readonly header: ReadonlyArray<string>;
  readonly rows: ReadonlyArray<{ readonly line: number; readonly cells: ReadonlyArray<string> }>;
}

const parseTsv = (text: string): Tsv => {
  const lines = text.split(/\r?\n/);

  const header = (lines[0] ?? '')
    .replace(/^\uFEFF/, '')
    .split('\t')
    .map((cell) => cell.trim().toLowerCase());

  return {
    header,
    rows: lines
      .slice(1)
      .flatMap((raw, index) =>
        raw.trim() === ''
          ? []
          : [{ line: index + 2, cells: raw.split('\t').map((cell) => cell.trim()) }],
      ),
  };
};

const cleanId = (cell: string): string => cell.replace(/[`*_]/g, '').trim();

const normalizeTableCell = (cell: string): string =>
  cleanId(cell).replace(/\s+/g, ' ').toLowerCase();

const tableCells = (raw: string): ReadonlyArray<string> | undefined => {
  const trimmed = raw.trim();

  if (!trimmed.includes('|')) return undefined;

  return trimmed
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim());
};

const isSeparator = (cells: ReadonlyArray<string>): boolean =>
  cells.length > 0 && cells.every((cell) => SEPARATOR_CELL.test(cell.replace(/\s+/g, '')));

const MERMAID_FENCE = /^ {0,3}(?:`{3,}|~{3,})\s*mermaid\b/i;

const layoutFindings = (lines: ReadonlyArray<Line>, reportPath: string): ReadonlyArray<Finding> => {
  const findings: Array<Finding> = [];
  const hasDiagram = lines.some((line) => line.fenced && MERMAID_FENCE.test(line.raw));

  const hasTable = lines.some((line, index) => {
    if (line.fenced) return false;
    const header = tableCells(line.raw);
    const next = lines[index + 1];
    const separator = next === undefined || next.fenced ? undefined : tableCells(next.raw);

    return (
      header !== undefined &&
      header.length > 0 &&
      separator !== undefined &&
      separator.length > 0 &&
      isSeparator(separator)
    );
  });

  if (!hasDiagram) {
    findings.push(
      finding(
        'diagram-required',
        reportPath,
        'The report has no Mermaid diagram.',
        'Add at least one Mermaid diagram under `## Diagrams and tables`.',
      ),
    );
  }

  if (!hasTable) {
    findings.push(
      finding(
        'table-required',
        reportPath,
        'The report has no Markdown table.',
        'Add compact tables, including the evidence quality table, under `## Diagrams and tables` or the relevant section.',
      ),
    );
  }

  return findings;
};

const knownFromReportTables = (lines: ReadonlyArray<Line>): ReadonlyArray<string> => {
  const ids: Array<string> = [];
  let inTable = false;

  for (const line of lines) {
    if (line.fenced) {
      inTable = false;
      continue;
    }

    const cells = tableCells(line.raw);

    if (cells === undefined) {
      inTable = false;
      continue;
    }

    if (!inTable) {
      const first = normalizeTableCell(cells[0] ?? '');
      inTable = first === 'id' || first === 'source id';
      continue;
    }

    if (isSeparator(cells)) continue;

    const id = cleanId(cells[0] ?? '');

    if (id !== '') ids.push(id);
  }

  return ids;
};

const stripInlineCode = (line: string): string => line.replace(/`+[^`]*`+/g, ' ');

const citedInLine = (line: string): ReadonlyArray<string> => {
  const text = stripInlineCode(line);
  const cited: Array<string> = [];

  for (const match of text.matchAll(/\[([^\]]*)\]/g)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;

    if (start > 0 && text.charAt(start - 1) === '!') continue;

    if (text.charAt(end) === '(') continue;

    for (const token of (match[1] ?? '').split(/[\s,;]+/)) {
      if (CITE_TOKEN.test(token) && HAS_DIGIT.test(token)) cited.push(token);
    }
  }

  return cited;
};

const unresolvedSourceFindings = (
  lines: ReadonlyArray<Line>,
  reportPath: string,
  known: ReadonlySet<string>,
  sourcesPath: string,
): ReadonlyArray<Finding> =>
  lines.flatMap((line, index) => {
    if (line.fenced) return [];
    const seen = new Set<string>();

    return citedInLine(line.raw).flatMap((token) => {
      if (known.has(token) || seen.has(token)) return [];
      seen.add(token);

      return [
        finding(
          'unresolved-source',
          `${reportPath}:${index + 1}`,
          `Cited source ID ${token} is not defined.`,
          `Add ${token} to ${sourcesPath} or to an inline source table with an \`ID\` column.`,
        ),
      ];
    });
  });

const claimFindings = (
  content: string,
  claimsPath: string,
  known: ReadonlySet<string>,
): ReadonlyArray<Finding> => {
  const { header, rows } = parseTsv(content);
  const labelIndex = header.indexOf('label');
  const sourceIndex = header.indexOf('source_ids');

  if (labelIndex === -1 || sourceIndex === -1) {
    return [
      finding(
        'claims-ledger',
        claimsPath,
        'The claims ledger header must include label and source_ids.',
        `Add label and source_ids columns to ${claimsPath}.`,
      ),
    ];
  }

  const labels = rows.flatMap((row) => {
    const raw = (row.cells[labelIndex] ?? '').trim();
    const label = raw.toLowerCase();

    return CLAIM_LABELS.some((candidate) => candidate === label)
      ? []
      : [
          finding(
            'claim-label',
            `${claimsPath}:${row.line}`,
            `Invalid claim label "${raw}"; expected measured, inferred, or guess.`,
            `Set the label to one of: ${CLAIM_LABELS.join(', ')}.`,
          ),
        ];
  });

  const sources = rows.flatMap((row) => {
    const raw = (row.cells[sourceIndex] ?? '').trim();
    const path = `${claimsPath}:${row.line}`;

    if (raw === '') {
      return [
        finding(
          'claim-source',
          path,
          'The claim row has no source ID and no explicit gap.',
          'Cite a known source ID or write gap in the source_ids column.',
        ),
      ];
    }

    const tokens = raw.split(/[\s,]+/).filter((token) => token !== '');

    if (tokens.length === 0) {
      return [
        finding(
          'claim-source',
          path,
          'The claim row has no source ID and no explicit gap.',
          'Cite a known source ID or write gap in the source_ids column.',
        ),
      ];
    }

    const seen = new Set<string>();

    return tokens.flatMap((token) => {
      if (token.toLowerCase() === 'gap' || known.has(token) || seen.has(token)) return [];
      seen.add(token);

      return [
        finding(
          'claim-source',
          path,
          `The claim cites unknown source ID ${token}.`,
          `Cite a known source ID or write gap in the source_ids column.`,
        ),
      ];
    });
  });

  return [...labels, ...sources];
};

const conflictFindings = (content: string, conflictsPath: string): ReadonlyArray<Finding> => {
  const { header, rows } = parseTsv(content);
  const statusIndex = header.indexOf('status');

  if (statusIndex === -1) {
    return [
      finding(
        'conflicts-ledger',
        conflictsPath,
        'The conflicts ledger header must include status.',
        `Add a status column to ${conflictsPath}.`,
      ),
    ];
  }

  return rows.flatMap((row) => {
    const raw = (row.cells[statusIndex] ?? '').trim();
    const status = raw.toLowerCase().replace(/\s+/g, ' ');

    return CONFLICT_STATUSES.some((candidate) => candidate === status)
      ? []
      : [
          finding(
            'conflict-status',
            `${conflictsPath}:${row.line}`,
            `Invalid conflict status "${raw}".`,
            `Set the status to one of: ${CONFLICT_STATUSES.join(', ')}.`,
          ),
        ];
  });
};

const findClosingTicks = (text: string, from: number, ticks: number): number => {
  let index = from;

  while (index < text.length) {
    if (text.charAt(index) === '`') {
      let run = 1;

      while (text.charAt(index + run) === '`') run += 1;

      if (run === ticks) return index;
      index += run;
      continue;
    }

    index += 1;
  }

  return -1;
};

const findLabelEnd = (line: string, start: number): number => {
  let depth = 1;
  let index = start + 1;

  while (index < line.length) {
    const char = line.charAt(index);

    if (char === '\\') {
      index += 2;
      continue;
    }

    if (char === '`') {
      let ticks = 1;

      while (line.charAt(index + ticks) === '`') ticks += 1;
      const close = findClosingTicks(line, index + ticks, ticks);
      index = close === -1 ? index + ticks : close + ticks;
      continue;
    }

    if (char === '[') depth += 1;
    else if (char === ']') {
      depth -= 1;

      if (depth === 0) return index;
    }

    index += 1;
  }

  return -1;
};

const skipToCloseParen = (line: string, from: number): number => {
  let index = from;
  let quote: string | undefined;
  let depth = 0;

  while (index < line.length) {
    const char = line.charAt(index);

    if (char === '\\' && index + 1 < line.length) {
      index += 2;
      continue;
    }

    if (quote !== undefined) {
      if (char === quote) quote = undefined;
      index += 1;
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      index += 1;
      continue;
    }

    if (char === '(') {
      depth += 1;
      index += 1;
      continue;
    }

    if (char === ')') {
      if (depth === 0) return index + 1;
      depth -= 1;
      index += 1;
      continue;
    }

    index += 1;
  }

  return -1;
};

interface ParsedLink {
  readonly target: string;
  readonly next: number;
}

const readDestination = (line: string, pos: number): ParsedLink | undefined => {
  let index = pos;

  while (line.charAt(index) === ' ' || line.charAt(index) === '\t') index += 1;

  if (line.charAt(index) === '<') {
    let close = index + 1;

    while (close < line.length && line.charAt(close) !== '>') {
      if (line.charAt(close) === '\\' && close + 1 < line.length) close += 1;
      close += 1;
    }

    if (close >= line.length) return undefined;
    const next = skipToCloseParen(line, close + 1);

    return next === -1 ? undefined : { target: line.slice(index + 1, close), next };
  }

  let depth = 0;
  let cursor = index;

  while (cursor < line.length) {
    const char = line.charAt(cursor);

    if (char === '\\' && cursor + 1 < line.length) {
      cursor += 2;
      continue;
    }

    if (char === '(') {
      depth += 1;
      cursor += 1;
      continue;
    }

    if (char === ')') {
      if (depth === 0) break;
      depth -= 1;
      cursor += 1;
      continue;
    }

    if (/\s/.test(char) && depth === 0) break;
    cursor += 1;
  }

  const target = line.slice(index, cursor);

  if (line.charAt(cursor) === ')') {
    return { target, next: cursor + 1 };
  }

  const next = skipToCloseParen(line, cursor);

  return next === -1 ? undefined : { target, next };
};

const parseInlineLink = (line: string, start: number): ParsedLink | undefined => {
  const labelEnd = findLabelEnd(line, start);

  if (labelEnd === -1 || line.charAt(labelEnd + 1) !== '(') return undefined;

  return readDestination(line, labelEnd + 2);
};

const cleanTarget = (raw: string): string | undefined => {
  const target = raw.trim();

  if (target === '') return undefined;

  if (target.startsWith('#')) return undefined;

  if (target.startsWith('//')) return undefined;

  if (SCHEME.test(target)) return undefined;

  const stripped = target.replace(/[?#].*$/, '').trim();

  return stripped === '' ? undefined : stripped;
};

/**
 * Local link and image targets in markdown, outside fenced code and inline
 * code spans, with query and fragment stripped.
 * @param markdown - the markdown text
 * @returns each local target with its 1-based line number
 */
export const localLinksOf = (markdown: string): ReadonlyArray<Link> => {
  const links: Array<Link> = [];
  const lines = scan(markdown);

  lines.forEach((line, index) => {
    if (line.fenced) return;
    const raw = line.raw;
    let cursor = 0;

    while (cursor < raw.length) {
      const char = raw.charAt(cursor);

      if (char === '\\') {
        cursor += 2;
        continue;
      }

      if (char === '`') {
        let ticks = 1;

        while (raw.charAt(cursor + ticks) === '`') ticks += 1;
        const close = findClosingTicks(raw, cursor + ticks, ticks);
        cursor = close === -1 ? cursor + ticks : close + ticks;
        continue;
      }

      if (char === '[') {
        const parsed = parseInlineLink(raw, cursor);

        if (parsed !== undefined) {
          const target = cleanTarget(parsed.target);

          if (target !== undefined) links.push({ target, line: index + 1 });
          cursor = parsed.next;
          continue;
        }
      }

      cursor += 1;
    }
  });

  return links;
};

const missingLinkFindings = (
  report: string,
  reportPath: string,
  existingLinks: ReadonlySet<string>,
): ReadonlyArray<Finding> =>
  localLinksOf(report).flatMap((link) =>
    existingLinks.has(link.target)
      ? []
      : [
          finding(
            'missing-link',
            `${reportPath}:${link.line}`,
            `Local link target ${link.target} does not exist.`,
            `Create ${link.target} or point the link at an existing file.`,
          ),
        ],
  );

/**
 * Test a research report and its ledgers against the contract.
 * @param input - the mode, report and ledger text, and existing link targets
 * @returns every finding, all errors, with line count, cap, and checked paths
 */
export const check = (input: CheckInput): CheckResult => {
  const limit = LINE_CAPS[input.mode];
  const reportPath = input.reportPath;

  if (input.report === undefined) {
    return {
      findings: [
        finding(
          'report-missing',
          reportPath,
          'The research report is missing.',
          `Write the research report at ${reportPath}.`,
        ),
      ],
      errors: 1,
      lines: 0,
      limit,
      reportPath,
      checked: [reportPath],
    };
  }

  const report = input.report;
  const lines = scan(report);
  const lineCount = lines.filter((line) => line.raw.trim() !== '').length;

  const ledgers: ReadonlyArray<readonly [string, string | undefined]> = [
    ['plan.md', input.plan],
    ['sources.tsv', input.sources],
    ['claims.tsv', input.claims],
    ['conflicts.tsv', input.conflicts],
    ['queries.tsv', input.queries],
  ];

  const pathOf = (name: string): string => ledgerPath(reportPath, name);

  const checked: Array<string> = [reportPath];

  for (const [name, content] of ledgers) {
    if (content !== undefined) checked.push(pathOf(name));
  }

  const findings: Array<Finding> = [
    ...headingFindings(lines, reportPath),
    ...lineCapFinding(lineCount, input.mode, limit, reportPath),
    ...placeholderFindings(reportPath, report),
  ];

  for (const [name, content] of ledgers) {
    if (content !== undefined) findings.push(...placeholderFindings(pathOf(name), content));
  }

  findings.push(...layoutFindings(lines, reportPath));

  const known = new Set<string>(knownFromReportTables(lines));
  const sourcesPath = pathOf('sources.tsv');

  if (input.sources !== undefined) {
    const parsed = parseTsv(input.sources);
    const idIndex = parsed.header.indexOf('id');

    if (idIndex === -1) {
      findings.push(
        finding(
          'sources-ledger',
          sourcesPath,
          'The sources ledger header must include id.',
          `Add an \`id\` column to ${sourcesPath}.`,
        ),
      );
    } else {
      for (const row of parsed.rows) {
        const id = cleanId(row.cells[idIndex] ?? '');

        if (id !== '') known.add(id);
      }
    }
  }

  findings.push(...unresolvedSourceFindings(lines, reportPath, known, sourcesPath));

  if (input.claims !== undefined) {
    findings.push(...claimFindings(input.claims, pathOf('claims.tsv'), known));
  }

  if (input.conflicts !== undefined) {
    findings.push(...conflictFindings(input.conflicts, pathOf('conflicts.tsv')));
  }

  findings.push(...missingLinkFindings(report, reportPath, input.existingLinks ?? new Set()));

  return {
    findings,
    errors: findings.length,
    lines: lineCount,
    limit,
    reportPath,
    checked,
  };
};

/**
 * Whether a string is a research mode.
 * @param value - the candidate mode
 */
export const isMode = (value: string): value is Mode => value === 'light' || value === 'deep';
