import * as Vitest from '@effect/vitest';
import * as Markdown from '../index.js';

Vitest.describe('Markdown.linesOf', () => {
  Vitest.it('yields every line in order, flagging fence lines and the code between them', () => {
    const lines = Markdown.linesOf('before\n```md\n# inside\n```\nafter');

    Vitest.expect(lines).toEqual([
      { text: 'before', fenced: false },
      { text: '```md', fenced: true },
      { text: '# inside', fenced: true },
      { text: '```', fenced: true },
      { text: 'after', fenced: false },
    ]);
  });

  Vitest.it('treats ~~~ as a fence and tolerates indentation before it', () => {
    const lines = Markdown.linesOf('  ~~~\ncode\n  ~~~\ntext');

    Vitest.expect(lines.map((line) => line.fenced)).toEqual([true, true, true, false]);
  });

  Vitest.it('splits on CRLF as well as LF', () => {
    Vitest.expect(Markdown.linesOf('a\r\nb').map((line) => line.text)).toEqual(['a', 'b']);
  });

  Vitest.it('keeps an unterminated fence open through the end of the body', () => {
    Vitest.expect(Markdown.linesOf('```\nx\ny').map((line) => line.fenced)).toEqual([
      true,
      true,
      true,
    ]);
  });
});
