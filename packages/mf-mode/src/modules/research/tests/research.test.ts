import * as Vitest from '@effect/vitest';
import {
  check,
  CLAIM_LABELS,
  CONFLICT_STATUSES,
  isMode,
  LINE_CAPS,
  localLinksOf,
  MODES,
  type Finding,
} from '../index.js';

const REPORT = 'scratchpad/demo/report.md';

const DIR = 'scratchpad/demo';

const HEADINGS = [
  'Answer and executive summary',
  'Method and scope',
  'Findings by topic',
  'Diagrams and tables',
  'What to spot-check',
  'Assumptions and confidence',
  'Conflicts and evidence quality',
  'Open questions and gaps',
  'Sources',
  'Experiment artifacts and paths',
  'Glossary',
] as const;

const CONTENT: ReadonlyMap<string, string> = new Map([
  ['Answer and executive summary', 'The answer is supported by the primary source [S1].'],
  ['Method and scope', 'Searched primary documents only.'],
  ['Findings by topic', 'One finding is measured.'],
  ['Diagrams and tables', '```mermaid\nflowchart LR\n  A[Question] --> B[Answer]\n```'],
  ['What to spot-check', 'Check the cited passage.'],
  ['Assumptions and confidence', 'Confidence is high.'],
  ['Conflicts and evidence quality', 'No conflicts.'],
  ['Open questions and gaps', 'No open questions.'],
  ['Sources', '| ID | Source |\n| --- | --- |\n| S1 | Primary source |'],
  ['Experiment artifacts and paths', 'No experiments.'],
  ['Glossary', 'Term: definition.'],
]);

const compose = (
  overrides: Readonly<Record<string, string>> = {},
  headings: ReadonlyArray<string> = HEADINGS,
): string =>
  `${headings
    .map((heading) => `## ${heading}\n${overrides[heading] ?? CONTENT.get(heading) ?? ''}`)
    .join('\n\n')}\n`;

const CLEAN = compose();

const without = (heading: string): string =>
  compose(
    {},
    HEADINGS.filter((candidate) => candidate !== heading),
  );

const replacing = (heading: string, content: string): string => compose({ [heading]: content });

const lineOf = (text: string, needle: string): number =>
  text.split(/\r?\n/).findIndex((line) => line.includes(needle)) + 1;

const rulesOf = (findings: ReadonlyArray<Finding>): ReadonlyArray<string> =>
  findings.map((finding) => finding.rule);

const nonBlank = (text: string): number =>
  text.split(/\r?\n/).filter((line) => line.trim() !== '').length;

const claimsWith = (rows: ReadonlyArray<string>, header = 'claim\tlabel\tsource_ids'): string =>
  `${[header, ...rows].join('\n')}\n`;

const conflictsWith = (rows: ReadonlyArray<string>, header = 'conflict_id\tstatus'): string =>
  `${[header, ...rows].join('\n')}\n`;

const atLines = (count: number): string => {
  const extra = count - nonBlank(CLEAN);
  const filler = Array.from({ length: Math.max(extra, 0) }, (_, index) => `Detail ${index + 1}`);

  return `${CLEAN}${filler.join('\n')}\n`;
};

Vitest.describe('check', () => {
  Vitest.it('passes a clean report with no findings', () => {
    const result = check({ mode: 'light', reportPath: REPORT, report: CLEAN });

    Vitest.expect(result.findings).toStrictEqual([]);
    Vitest.expect(result.errors).toBe(0);
    Vitest.expect(result.lines).toBe(nonBlank(CLEAN));
    Vitest.expect(result.limit).toBe(LINE_CAPS.light);
    Vitest.expect(result.reportPath).toBe(REPORT);
    Vitest.expect(result.checked).toStrictEqual([REPORT]);
  });

  Vitest.it('reports a missing report once and ignores its ledgers', () => {
    const result = check({
      mode: 'deep',
      reportPath: REPORT,
      plan: 'Plan\n',
      sources: 'id\nA-S1\n',
    });

    Vitest.expect(rulesOf(result.findings)).toStrictEqual(['report-missing']);
    Vitest.expect(result.findings[0]?.path).toBe(REPORT);
    Vitest.expect(result.findings[0]?.fix).toContain(REPORT);
    Vitest.expect(result.errors).toBe(1);
    Vitest.expect(result.lines).toBe(0);
    Vitest.expect(result.limit).toBe(LINE_CAPS.deep);
    Vitest.expect(result.checked).toStrictEqual([REPORT]);
  });

  Vitest.describe('missing headings', () => {
    Vitest.it('names What to spot-check when it is missing', () => {
      const report = without('What to spot-check');
      const result = check({ mode: 'light', reportPath: REPORT, report });

      Vitest.expect(rulesOf(result.findings)).toStrictEqual(['missing-heading']);
      Vitest.expect(result.findings[0]?.path).toBe(REPORT);
      Vitest.expect(result.findings[0]?.fix).toContain('## What to spot-check');
    });

    Vitest.it('reports every missing concept in contract order', () => {
      const report = compose({}, [
        'Method and scope',
        'Findings by topic',
        'Diagrams and tables',
        'What to spot-check',
        'Sources',
        'Experiment artifacts and paths',
        'Glossary',
      ]);

      const result = check({ mode: 'light', reportPath: REPORT, report });

      Vitest.expect(rulesOf(result.findings)).toStrictEqual([
        'missing-heading',
        'missing-heading',
        'missing-heading',
        'missing-heading',
        'missing-heading',
      ]);
      Vitest.expect(result.findings.map((finding) => finding.fix)).toStrictEqual([
        Vitest.expect.stringContaining('## Answer and executive summary'),
        Vitest.expect.stringContaining('## Assumptions'),
        Vitest.expect.stringContaining('## Confidence'),
        Vitest.expect.stringContaining('## Conflicts'),
        Vitest.expect.stringContaining('## Open questions and gaps'),
      ]);
    });

    Vitest.it('accepts combined headings and leading numbering', () => {
      const combined = compose({}, [
        '1. Answer and executive summary',
        '2) Method and scope',
        'Findings by topic',
        'Diagrams and tables',
        'What to spot-check',
        'Assumptions and confidence',
        'Conflicts and evidence quality',
        'Open questions and gaps',
        'Sources',
        'Experiment artifacts and paths',
        'Glossary',
      ]);

      Vitest.expect(
        check({ mode: 'light', reportPath: REPORT, report: combined }).findings,
      ).toStrictEqual([]);
    });
  });

  Vitest.describe('line caps', () => {
    Vitest.it('allows a report at the light cap and fails one line over', () => {
      const atCap = check({
        mode: 'light',
        reportPath: REPORT,
        report: atLines(LINE_CAPS.light),
      });

      Vitest.expect(atCap.lines).toBe(LINE_CAPS.light);
      Vitest.expect(atCap.findings).toStrictEqual([]);

      const over = check({
        mode: 'light',
        reportPath: REPORT,
        report: atLines(LINE_CAPS.light + 1),
      });

      Vitest.expect(over.lines).toBe(LINE_CAPS.light + 1);
      Vitest.expect(rulesOf(over.findings)).toStrictEqual(['line-cap']);
      Vitest.expect(over.findings[0]?.path).toBe(REPORT);
      Vitest.expect(over.findings[0]?.message).toContain(String(LINE_CAPS.light + 1));
      Vitest.expect(over.findings[0]?.message).toContain('light');
      Vitest.expect(over.findings[0]?.message).toContain(String(LINE_CAPS.light));
    });

    Vitest.it('allows a report at the deep cap and fails one line over', () => {
      const atCap = check({
        mode: 'deep',
        reportPath: REPORT,
        report: atLines(LINE_CAPS.deep),
      });

      Vitest.expect(atCap.lines).toBe(LINE_CAPS.deep);
      Vitest.expect(atCap.findings).toStrictEqual([]);

      const over = check({
        mode: 'deep',
        reportPath: REPORT,
        report: atLines(LINE_CAPS.deep + 1),
      });

      Vitest.expect(over.lines).toBe(LINE_CAPS.deep + 1);
      Vitest.expect(rulesOf(over.findings)).toStrictEqual(['line-cap']);
      Vitest.expect(over.findings[0]?.message).toContain('deep');
      Vitest.expect(over.findings[0]?.message).toContain(String(LINE_CAPS.deep));
    });
  });

  Vitest.describe('placeholders', () => {
    Vitest.it('flags every marker in the report and each ledger with its line', () => {
      const report = replacing('Findings by topic', 'TODO: fill this in.');
      const plan = 'Plan\nTBD: fill\nFIXME: fix\nPlaceholder text\n';

      const result = check({
        mode: 'light',
        reportPath: REPORT,
        report,
        plan,
      });

      Vitest.expect(rulesOf(result.findings)).toStrictEqual([
        'placeholder',
        'placeholder',
        'placeholder',
        'placeholder',
      ]);
      Vitest.expect(result.findings.map((finding) => finding.path)).toStrictEqual([
        `${REPORT}:${lineOf(report, 'TODO')}`,
        `${DIR}/plan.md:2`,
        `${DIR}/plan.md:3`,
        `${DIR}/plan.md:4`,
      ]);
      Vitest.expect(result.findings[0]?.message).toContain('TODO');
      Vitest.expect(result.findings[0]?.fix).toMatch(/replace or remove/i);
      Vitest.expect(result.findings[3]?.message).toContain('Placeholder');
    });

    Vitest.it('does not flag lowercase tokens', () => {
      const report = replacing('Findings by topic', 'A todo list and tbd note.');

      Vitest.expect(check({ mode: 'light', reportPath: REPORT, report }).findings).toStrictEqual(
        [],
      );
    });
  });

  Vitest.describe('layout', () => {
    Vitest.it('requires a Mermaid diagram', () => {
      const report = replacing('Diagrams and tables', 'No diagrams.');
      const result = check({ mode: 'light', reportPath: REPORT, report });

      Vitest.expect(rulesOf(result.findings)).toStrictEqual(['diagram-required']);
      Vitest.expect(result.findings[0]?.path).toBe(REPORT);
      Vitest.expect(result.findings[0]?.fix).toContain('Mermaid');
    });

    Vitest.it('requires a Markdown table', () => {
      const report = compose({
        'Answer and executive summary': 'The answer is plain.',
        Sources: 'S1 primary source',
      });

      const result = check({ mode: 'light', reportPath: REPORT, report });

      Vitest.expect(rulesOf(result.findings)).toStrictEqual(['table-required']);
      Vitest.expect(result.findings[0]?.path).toBe(REPORT);
      Vitest.expect(result.findings[0]?.fix).toContain('table');
    });

    Vitest.it('accepts a Mermaid diagram and a Markdown table', () => {
      const result = check({ mode: 'light', reportPath: REPORT, report: CLEAN });

      Vitest.expect(result.findings).toStrictEqual([]);
    });
  });

  Vitest.describe('sources', () => {
    Vitest.it('flags a citation missing from the sources ledger and inline table', () => {
      const report = replacing('Findings by topic', 'The claim cites [S9].');
      const result = check({ mode: 'light', reportPath: REPORT, report });

      Vitest.expect(rulesOf(result.findings)).toStrictEqual(['unresolved-source']);
      Vitest.expect(result.findings[0]?.path).toBe(`${REPORT}:${lineOf(report, '[S9]')}`);
      Vitest.expect(result.findings[0]?.message).toContain('S9');
      Vitest.expect(result.findings[0]?.fix).toContain('sources.tsv');
      Vitest.expect(result.findings[0]?.fix).toContain('inline source table');
    });

    Vitest.it('resolves citations from a Source ID table and from sources.tsv', () => {
      const inline = replacing(
        'Sources',
        '| Source ID | Source |\n| --- | --- |\n| **S2** | Second source |',
      );

      const inlineReport = inline.replace('[S1]', '[S2, note]');

      Vitest.expect(
        check({ mode: 'light', reportPath: REPORT, report: inlineReport }).findings,
      ).toStrictEqual([]);

      const fromLedger = replacing('Findings by topic', 'The claim cites [A-S1; S1].');

      Vitest.expect(
        check({
          mode: 'light',
          reportPath: REPORT,
          report: fromLedger,
          sources: 'id\ttitle\nA-S1\tLedger source\n',
        }).findings,
      ).toStrictEqual([]);
    });

    Vitest.it('ignores citations inside inline code and fenced blocks', () => {
      const report = replacing(
        'Findings by topic',
        ['Inline `[S8]` is ignored.', '```md', '[S8] is also ignored.', '```'].join('\n'),
      );

      Vitest.expect(check({ mode: 'light', reportPath: REPORT, report }).findings).toStrictEqual(
        [],
      );
    });

    Vitest.it('requires an id column in sources.tsv', () => {
      const result = check({
        mode: 'light',
        reportPath: REPORT,
        report: CLEAN,
        sources: 'title\turl\nSource\thttps://example.com\n',
      });

      Vitest.expect(rulesOf(result.findings)).toStrictEqual(['sources-ledger']);
      Vitest.expect(result.findings[0]?.path).toBe(`${DIR}/sources.tsv`);
      Vitest.expect(result.findings[0]?.fix).toContain('id');
    });
  });

  Vitest.describe('claims ledger', () => {
    Vitest.it('accepts every canonical label, a resolved source, and gap', () => {
      const result = check({
        mode: 'light',
        reportPath: REPORT,
        report: CLEAN,
        claims: claimsWith(['A\tmeasured\tS1', 'B\tinferred\tGAP', 'C\tguess\tgap, S1']),
      });

      Vitest.expect(result.findings).toStrictEqual([]);
    });

    for (const label of CLAIM_LABELS) {
      Vitest.it(`accepts the ${label} label`, () => {
        const result = check({
          mode: 'light',
          reportPath: REPORT,
          report: CLEAN,
          claims: claimsWith([`A\t${label}\tS1`]),
        });

        Vitest.expect(result.findings).toStrictEqual([]);
      });
    }

    Vitest.it('flags an invalid label', () => {
      const result = check({
        mode: 'light',
        reportPath: REPORT,
        report: CLEAN,
        claims: claimsWith(['A\tfact\tS1']),
      });

      Vitest.expect(rulesOf(result.findings)).toStrictEqual(['claim-label']);
      Vitest.expect(result.findings[0]?.path).toBe(`${DIR}/claims.tsv:2`);
      Vitest.expect(result.findings[0]?.fix).toContain('label');
    });

    Vitest.it('flags a missing source and an unresolved source', () => {
      const result = check({
        mode: 'light',
        reportPath: REPORT,
        report: CLEAN,
        claims: claimsWith(['A\tmeasured\t', 'B\tinferred\tS9']),
      });

      Vitest.expect(rulesOf(result.findings)).toStrictEqual(['claim-source', 'claim-source']);
      Vitest.expect(result.findings[0]?.path).toBe(`${DIR}/claims.tsv:2`);
      Vitest.expect(result.findings[0]?.message).toContain('no source');
      Vitest.expect(result.findings[0]?.message).toContain('gap');
      Vitest.expect(result.findings[1]?.path).toBe(`${DIR}/claims.tsv:3`);
      Vitest.expect(result.findings[1]?.message).toContain('S9');
      Vitest.expect(result.findings[1]?.fix).toContain('gap');
    });

    Vitest.it('requires label and source_ids headers with one ledger finding', () => {
      const result = check({
        mode: 'light',
        reportPath: REPORT,
        report: CLEAN,
        claims: claimsWith(['A\tmeasured'], 'claim\tlabel'),
      });

      Vitest.expect(rulesOf(result.findings)).toStrictEqual(['claims-ledger']);
      Vitest.expect(result.findings[0]?.path).toBe(`${DIR}/claims.tsv`);
      Vitest.expect(result.findings[0]?.message).toContain('label');
      Vitest.expect(result.findings[0]?.message).toContain('source_ids');
    });
  });

  Vitest.describe('conflicts ledger', () => {
    Vitest.it('accepts every canonical status', () => {
      const result = check({
        mode: 'light',
        reportPath: REPORT,
        report: CLEAN,
        conflicts: conflictsWith(CONFLICT_STATUSES.map((status, index) => `C${index}\t${status}`)),
      });

      Vitest.expect(result.findings).toStrictEqual([]);
    });

    Vitest.it('compares case-insensitively and collapses spaces', () => {
      const result = check({
        mode: 'light',
        reportPath: REPORT,
        report: CLEAN,
        conflicts: conflictsWith(['C1\tResolved   By Primary Source']),
      });

      Vitest.expect(result.findings).toStrictEqual([]);
    });

    Vitest.it('flags an invalid status and lists every allowed status', () => {
      const result = check({
        mode: 'light',
        reportPath: REPORT,
        report: CLEAN,
        conflicts: conflictsWith(['C1\tbogus']),
      });

      Vitest.expect(rulesOf(result.findings)).toStrictEqual(['conflict-status']);
      Vitest.expect(result.findings[0]?.path).toBe(`${DIR}/conflicts.tsv:2`);

      for (const status of CONFLICT_STATUSES) {
        Vitest.expect(result.findings[0]?.fix).toContain(status);
      }
    });

    Vitest.it('requires a status header with one ledger finding', () => {
      const result = check({
        mode: 'light',
        reportPath: REPORT,
        report: CLEAN,
        conflicts: conflictsWith(['C1\tnone'], 'conflict_id\tnote'),
      });

      Vitest.expect(rulesOf(result.findings)).toStrictEqual(['conflicts-ledger']);
      Vitest.expect(result.findings[0]?.path).toBe(`${DIR}/conflicts.tsv`);
      Vitest.expect(result.findings[0]?.fix).toContain('status');
    });
  });

  Vitest.describe('local links', () => {
    Vitest.it('passes an existing local link and fails a missing one', () => {
      const report = replacing('Findings by topic', 'See [appendix](appendix.md).');

      Vitest.expect(
        check({
          mode: 'light',
          reportPath: REPORT,
          report,
          existingLinks: new Set(['appendix.md']),
        }).findings,
      ).toStrictEqual([]);

      const missing = check({ mode: 'light', reportPath: REPORT, report });

      Vitest.expect(rulesOf(missing.findings)).toStrictEqual(['missing-link']);
      Vitest.expect(missing.findings[0]?.path).toBe(`${REPORT}:${lineOf(report, 'appendix.md')}`);
      Vitest.expect(missing.findings[0]?.fix).toContain('appendix.md');
    });

    Vitest.it('ignores external, protocol-relative, and anchor targets', () => {
      Vitest.expect(
        localLinksOf(
          [
            '[site](https://example.com/a.md)',
            '[mail](mailto:a@example.com)',
            '[cdn](//cdn.example.com/x.md)',
            '[top](#answer)',
            '[empty]()',
          ].join('\n'),
        ),
      ).toStrictEqual([]);
    });

    Vitest.it('strips fragments and queries from local targets', () => {
      Vitest.expect(
        localLinksOf(
          [
            '[doc](notes.md#part)',
            '[other](notes.md?raw=1#top)',
            '![figure](figures/plot.png?v=2)',
          ].join('\n'),
        ),
      ).toStrictEqual([
        { target: 'notes.md', line: 1 },
        { target: 'notes.md', line: 2 },
        { target: 'figures/plot.png', line: 3 },
      ]);
    });

    Vitest.it('reads optional titles and angle-wrapped targets', () => {
      Vitest.expect(
        localLinksOf(
          ['[one](<notes with space.md> "Title")', "[two](plain.md 'Title')"].join('\n'),
        ),
      ).toStrictEqual([
        { target: 'notes with space.md', line: 1 },
        { target: 'plain.md', line: 2 },
      ]);
    });

    Vitest.it('ignores links in fenced blocks and inline code spans', () => {
      const markdown = [
        '```md',
        '[fenced](bad.md)',
        '```',
        'Inline `[code](bad2.md)` stays ignored.',
        'Real [doc](good.md).',
      ].join('\n');

      Vitest.expect(localLinksOf(markdown)).toStrictEqual([{ target: 'good.md', line: 5 }]);
    });

    Vitest.it('reports 1-based line numbers for links and images', () => {
      const markdown = ['# Title', '', 'First [one](one.md).', '', 'Second ![two](two.png).'].join(
        '\n',
      );

      Vitest.expect(localLinksOf(markdown)).toStrictEqual([
        { target: 'one.md', line: 3 },
        { target: 'two.png', line: 5 },
      ]);
    });
  });

  Vitest.it('lists the report and each provided ledger as checked paths', () => {
    const result = check({
      mode: 'light',
      reportPath: REPORT,
      report: CLEAN,
      plan: 'Plan.\n',
      sources: 'id\ttitle\nS1\tPrimary source\n',
      claims: 'claim\tlabel\tsource_ids\nA\tmeasured\tS1\n',
      conflicts: 'conflict_id\tstatus\nC1\topen\n',
      queries: 'query_id\tquery\nQ1\tprimary\n',
    });

    Vitest.expect(result.findings).toStrictEqual([]);
    Vitest.expect(result.checked).toStrictEqual([
      REPORT,
      `${DIR}/plan.md`,
      `${DIR}/sources.tsv`,
      `${DIR}/claims.tsv`,
      `${DIR}/conflicts.tsv`,
      `${DIR}/queries.tsv`,
    ]);
  });

  Vitest.it('reports findings in deterministic rule order', () => {
    const report = replacing('Findings by topic', 'TODO [S9] [missing](gone.md).');

    const result = check({
      mode: 'light',
      reportPath: REPORT,
      report,
      plan: 'TODO\n',
      sources: 'title\nx\n',
      claims: 'claim\tlabel\tsource_ids\nA\tfact\t\n',
      conflicts: 'conflict_id\tstatus\nC1\tbogus\n',
    });

    Vitest.expect(rulesOf(result.findings)).toStrictEqual([
      'placeholder',
      'placeholder',
      'sources-ledger',
      'unresolved-source',
      'claim-label',
      'claim-source',
      'conflict-status',
      'missing-link',
    ]);
  });
});

Vitest.describe('isMode', () => {
  Vitest.it('accepts only the research modes', () => {
    for (const mode of MODES) Vitest.expect(isMode(mode)).toBe(true);
    Vitest.expect(isMode('fast')).toBe(false);
    Vitest.expect(isMode('')).toBe(false);
  });
});
