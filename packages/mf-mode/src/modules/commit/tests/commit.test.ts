import * as Vitest from '@effect/vitest';
import { coAuthorLines, render } from '../index.js';

const SCISSORS = '# ------------------------ >8 ------------------------';

Vitest.describe('coAuthorLines', () => {
  Vitest.it('flags uppercase and lowercase trailers with their line numbers', () => {
    const message = [
      'feat: add a thing',
      '',
      'Body text.',
      '',
      'Co-Authored-By: Claude <noreply@anthropic.com>',
      'co-authored-by: Someone <someone@example.com>',
    ].join('\n');

    Vitest.expect(coAuthorLines(message)).toEqual([
      { line: 5, text: 'Co-Authored-By: Claude <noreply@anthropic.com>' },
      { line: 6, text: 'co-authored-by: Someone <someone@example.com>' },
    ]);
  });

  Vitest.it('flags a trailer with leading whitespace', () => {
    Vitest.expect(coAuthorLines('fix: x\n\n   Co-authored-by: A <a@example.com>\n')).toEqual([
      { line: 3, text: '   Co-authored-by: A <a@example.com>' },
    ]);
  });

  Vitest.it('handles CRLF line endings', () => {
    Vitest.expect(coAuthorLines('fix: x\r\n\r\nCo-authored-by: A <a@example.com>\r\n')).toEqual([
      { line: 3, text: 'Co-authored-by: A <a@example.com>' },
    ]);
  });

  Vitest.it('returns nothing for a clean message', () => {
    Vitest.expect(coAuthorLines('test: clean\n\nSigned-off-by: A <a@example.com>\n')).toEqual([]);
  });

  Vitest.it('ignores everything after the scissors line', () => {
    const message = [
      'fix: x',
      '',
      SCISSORS,
      '# Do not modify or remove the line above.',
      'diff --git a/NOTES b/NOTES',
      ' Co-authored-by: A <a@example.com>',
    ].join('\n');

    Vitest.expect(coAuthorLines(message)).toEqual([]);
  });

  Vitest.it('honors a scissors line with another comment character', () => {
    Vitest.expect(
      coAuthorLines(`fix: x\n\n${SCISSORS.replace('#', ';')}\nCo-authored-by: A <a@example.com>`),
    ).toEqual([]);
  });

  Vitest.it('does not flag a mid-sentence mention', () => {
    Vitest.expect(coAuthorLines('docs: x\n\nsee the Co-authored-by: rule\n')).toEqual([]);
  });
});

Vitest.describe('render', () => {
  Vitest.it('prints one label:line: text row per finding', () => {
    const message =
      'fix: x\n\nCo-authored-by: A <a@example.com>\nco-authored-by: B <b@example.com>';

    Vitest.expect(render('abc1234', coAuthorLines(message))).toBe(
      'abc1234:3: Co-authored-by: A <a@example.com>\nabc1234:4: co-authored-by: B <b@example.com>',
    );
  });

  Vitest.it('prints nothing for a clean message', () => {
    Vitest.expect(render('.git/COMMIT_EDITMSG', coAuthorLines('fix: x'))).toBe('');
  });
});
