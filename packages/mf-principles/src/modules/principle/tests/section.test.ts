import * as Vitest from '@effect/vitest';
import * as Principle from '../index.js';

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

Vitest.describe('Principle.sectionOf', () => {
  Vitest.it(
    'returns the heading and its body, through deeper headings, up to the next same-or-higher heading',
    () => {
      Vitest.expect(Principle.sectionOf(BODY, 'Rules')).toBe(
        '## Rules\n\n- One.\n\n```md\n## Not a heading\n```\n\n### Sub\n\nDeep.',
      );
      Vitest.expect(Principle.sectionOf(BODY, 'Sub')).toBe('### Sub\n\nDeep.');
      Vitest.expect(Principle.sectionOf(BODY, 'Next')).toBe('## Next\n\nAfter.');
    },
  );

  Vitest.it('matches the heading text case-insensitively and trimmed', () => {
    Vitest.expect(Principle.sectionOf(BODY, '  rULES ')).toBe(Principle.sectionOf(BODY, 'Rules'));
  });

  Vitest.it('ignores headings inside fenced code', () => {
    Vitest.expect(Principle.sectionOf(BODY, 'Not a heading')).toBeUndefined();
  });

  Vitest.it('returns undefined when no heading matches', () => {
    Vitest.expect(Principle.sectionOf(BODY, 'Missing')).toBeUndefined();
  });

  Vitest.it('uses the first matching heading', () => {
    const twice = '## Dup\n\nFirst.\n\n## Dup\n\nSecond.\n';
    Vitest.expect(Principle.sectionOf(twice, 'Dup')).toBe('## Dup\n\nFirst.');
  });
});
