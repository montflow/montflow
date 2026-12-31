import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Path } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import * as ResearchEngines from '../research-engines.apps.module.js';

const CLEAN_REPORT = [
  '## Answer and executive summary',
  'The answer is supported by the primary source [S1].',
  '',
  '## Method and scope',
  'Searched primary documents only. See [appendix](appendix.md) and [notes](notes.md).',
  '',
  '## Findings by topic',
  'One finding is measured.',
  '',
  '## Diagrams and tables',
  '```mermaid',
  'flowchart LR',
  '  A[Question] --> B[Answer]',
  '```',
  '',
  '## What to spot-check',
  'Check the cited passage.',
  '',
  '## Assumptions and confidence',
  'Confidence is high.',
  '',
  '## Conflicts and evidence quality',
  'No conflicts.',
  '',
  '## Open questions and gaps',
  'No open questions.',
  '',
  '## Sources',
  '| ID | Source |',
  '| --- | --- |',
  '| S1 | Primary source |',
  '',
  '## Experiment artifacts and paths',
  'No experiments.',
  '',
  '## Glossary',
  'Term: definition.',
  '',
].join('\n');

const freshRoot = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem;

  return yield* fs.makeTempDirectoryScoped({ prefix: 'mf-mode-research-' });
});

const writeFile = Effect.fnUntraced(function* (file: string, text: string) {
  const fs = yield* FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(path.dirname(file), { recursive: true });
  yield* fs.writeFileString(file, text);
});

const lineOf = (text: string, needle: string): number =>
  text.split(/\r?\n/).findIndex((line) => line.includes(needle)) + 1;

Vitest.describe('research engine', () => {
  Vitest.it.effect('passes a clean report and ledgers with existing links', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot();
      const dir = `${root}/scratchpad/demo`;
      yield* writeFile(`${dir}/report.md`, CLEAN_REPORT);
      yield* writeFile(`${dir}/appendix.md`, 'Appendix.\n');
      yield* writeFile(`${root}/notes.md`, 'Root note.\n');
      yield* writeFile(`${dir}/plan.md`, 'Restated topic and budget.\n');
      yield* writeFile(`${dir}/sources.tsv`, 'id\ttitle\nS1\tPrimary source\n');
      yield* writeFile(`${dir}/claims.tsv`, 'claim\tlabel\tsource_ids\nA\tmeasured\tS1\n');
      yield* writeFile(`${dir}/conflicts.tsv`, 'conflict_id\tstatus\nC1\topen\n');
      yield* writeFile(`${dir}/queries.tsv`, 'query_id\tquery\nQ1\tprimary\n');

      const result = yield* ResearchEngines.check(root, 'demo', 'light');

      Vitest.expect(result.findings).toStrictEqual([]);
      Vitest.expect(result.errors).toBe(0);
      Vitest.expect(result.reportPath).toBe('scratchpad/demo/report.md');
      Vitest.expect(result.lines).toBeGreaterThan(0);
      Vitest.expect(result.limit).toBe(120);
      Vitest.expect(result.checked).toStrictEqual([
        'scratchpad/demo/report.md',
        'scratchpad/demo/plan.md',
        'scratchpad/demo/sources.tsv',
        'scratchpad/demo/claims.tsv',
        'scratchpad/demo/conflicts.tsv',
        'scratchpad/demo/queries.tsv',
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('returns report-missing when the report file is absent', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot();
      const result = yield* ResearchEngines.check(root, 'demo', 'light');

      Vitest.expect(result.findings).toHaveLength(1);
      Vitest.expect(result.findings[0]?.rule).toBe('report-missing');
      Vitest.expect(result.findings[0]?.path).toBe('scratchpad/demo/report.md');
      Vitest.expect(result.errors).toBe(1);
      Vitest.expect(result.lines).toBe(0);
      Vitest.expect(result.limit).toBe(120);
      Vitest.expect(result.checked).toStrictEqual(['scratchpad/demo/report.md']);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('fails a local link whose target does not exist', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot();
      const report = CLEAN_REPORT.replace('[appendix](appendix.md)', '[gone](gone.md)');
      yield* writeFile(`${root}/scratchpad/demo/report.md`, report);
      yield* writeFile(`${root}/notes.md`, 'Root note.\n');

      const result = yield* ResearchEngines.check(root, 'demo', 'light');

      Vitest.expect(result.findings).toHaveLength(1);
      Vitest.expect(result.findings[0]?.rule).toBe('missing-link');
      Vitest.expect(result.findings[0]?.path).toBe(
        `scratchpad/demo/report.md:${lineOf(report, 'gone.md')}`,
      );
      Vitest.expect(result.findings[0]?.fix).toContain('gone.md');
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
