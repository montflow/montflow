import * as Vitest from '@effect/vitest';
import * as IndexLinks from '../index.js';

Vitest.describe('IndexLinks.indexLinks', () => {
  Vitest.it('flags a page that the index does not link', () => {
    const findings = IndexLinks.indexLinks({
      indexFile: 'wiki/index.md',
      indexText: 'Start at [a](./a.md).',
      pages: ['wiki/a.md', 'wiki/b.md'],
    });

    Vitest.expect(findings).toStrictEqual([
      { file: 'wiki/index.md', check: 'index-links', message: 'does not link to wiki/b.md' },
    ]);
  });

  Vitest.it('passes when every page is linked, with or without ./ and #fragment', () => {
    const findings = IndexLinks.indexLinks({
      indexFile: 'packages/mf-skills/wiki/index.md',
      indexText: '[A](./a.md) and [B](b.md#top)',
      pages: ['packages/mf-skills/wiki/a.md', 'packages/mf-skills/wiki/b.md'],
    });

    Vitest.expect(findings).toStrictEqual([]);
  });

  Vitest.it('does not count a link inside a code fence as a link', () => {
    const findings = IndexLinks.indexLinks({
      indexFile: 'wiki/index.md',
      indexText: ['```md', '[a](./a.md)', '```'].join('\n'),
      pages: ['wiki/a.md'],
    });

    Vitest.expect(findings.map((finding) => finding.message)).toStrictEqual([
      'does not link to wiki/a.md',
    ]);
  });
});
