import * as Vitest from '@effect/vitest';
import * as Markdown from '../index.js';

const BODY = [
  '# Demo',
  '',
  'Statement.',
  '',
  '## Rules',
  '',
  '- One.',
  '',
  '```md',
  '## Not a heading',
  '```',
  '',
  '### Sub',
  '',
  'Deep.',
  '',
  '## Next',
  '',
  'After.',
  '',
].join('\n');

Vitest.describe('Markdown.sectionOf', () => {
  Vitest.it(
    'returns the heading and its body, through deeper headings, up to the next same-or-higher heading',
    () => {
      Vitest.expect(Markdown.sectionOf(BODY, 'Rules')).toBe(
        '## Rules\n\n- One.\n\n```md\n## Not a heading\n```\n\n### Sub\n\nDeep.',
      );
      Vitest.expect(Markdown.sectionOf(BODY, 'Sub')).toBe('### Sub\n\nDeep.');
      Vitest.expect(Markdown.sectionOf(BODY, 'Next')).toBe('## Next\n\nAfter.');
    },
  );

  Vitest.it('ends a section at a higher-level heading too', () => {
    const higher = '## A\n\nx\n\n# Top\n\ny';

    Vitest.expect(Markdown.sectionOf(higher, 'A')).toBe('## A\n\nx');
  });

  Vitest.it('matches the heading text case-insensitively and trimmed', () => {
    Vitest.expect(Markdown.sectionOf(BODY, '  rULES ')).toBe(Markdown.sectionOf(BODY, 'Rules'));
  });

  Vitest.it('ignores headings inside fenced code', () => {
    Vitest.expect(Markdown.sectionOf(BODY, 'Not a heading')).toBeUndefined();
  });

  Vitest.it('returns undefined when no heading matches', () => {
    Vitest.expect(Markdown.sectionOf(BODY, 'Missing')).toBeUndefined();
  });

  Vitest.it('uses the first matching heading', () => {
    const twice = '## Dup\n\nFirst.\n\n## Dup\n\nSecond.\n';

    Vitest.expect(Markdown.sectionOf(twice, 'Dup')).toBe('## Dup\n\nFirst.');
  });
});
