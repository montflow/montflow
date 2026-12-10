import * as Vitest from '@effect/vitest';
import * as ForbiddenSections from '../index.js';

const check = (text: string) => ForbiddenSections.forbiddenSections({ file: 'wiki/page.md', text });

Vitest.describe('ForbiddenSections.forbiddenSections', () => {
  Vitest.it('flags each forbidden heading, case-insensitively, with its line', () => {
    const findings = check(
      ['# Page', '## decisions', '## Decision log', '## Roadmap', '## Next steps'].join('\n'),
    );

    Vitest.expect(findings.map((finding) => finding.message)).toStrictEqual([
      'line 2: forbidden heading "decisions"',
      'line 3: forbidden heading "Decision log"',
      'line 4: forbidden heading "Roadmap"',
      'line 5: forbidden heading "Next steps"',
    ]);
    Vitest.expect(findings[0]?.check).toBe('forbidden-sections');
    Vitest.expect(findings[0]?.file).toBe('wiki/page.md');
  });

  Vitest.it('flags Work remaining, Author, Changelog, Asking the reviewer, To be addressed', () => {
    const findings = check(
      [
        '## Work remaining',
        '## Author',
        '## Changelog',
        '## Asking the reviewer',
        '## To be addressed',
      ].join('\n'),
    );

    Vitest.expect(findings).toHaveLength(5);
  });

  Vitest.it('flags a "This page will be updated" note in prose', () => {
    const findings = check('Value line.\n\nThis page will be updated soon.');

    Vitest.expect(findings).toStrictEqual([
      {
        file: 'wiki/page.md',
        check: 'forbidden-sections',
        message: 'line 3: forbidden planning note',
      },
    ]);
  });

  Vitest.it('passes a page with allowed headings and no notes', () => {
    Vitest.expect(check('Pick the page you need.\n\n## Pages\n\n## See also')).toStrictEqual([]);
  });

  Vitest.it('ignores a forbidden heading that is an example inside a code fence', () => {
    const findings = check(['Value line.', '```md', '## Roadmap', '```'].join('\n'));

    Vitest.expect(findings).toStrictEqual([]);
  });
});
