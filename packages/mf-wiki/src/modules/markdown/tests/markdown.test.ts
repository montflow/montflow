import * as Vitest from '@effect/vitest';
import * as Markdown from '../index.js';

Vitest.describe('Markdown.proseLines', () => {
  Vitest.it('drops fenced code blocks and their fence lines, keeping line numbers', () => {
    const source = ['# Title', '```md', '## Roadmap', '```', 'after'].join('\n');

    Vitest.expect(Markdown.proseLines(source)).toStrictEqual([
      { number: 1, text: '# Title' },
      { number: 5, text: 'after' },
    ]);
  });

  Vitest.it('closes a fence only with the same character and at least the same length', () => {
    const source = ['````', '```', '## Inside', '````', 'outside'].join('\n');

    Vitest.expect(Markdown.proseLines(source)).toStrictEqual([{ number: 5, text: 'outside' }]);
  });

  Vitest.it('treats a tilde fence the same as a backtick fence', () => {
    const source = ['~~~', '## Inside', '~~~', '## Outside'].join('\n');

    Vitest.expect(Markdown.proseLines(source)).toStrictEqual([{ number: 4, text: '## Outside' }]);
  });
});

Vitest.describe('Markdown.headings', () => {
  Vitest.it('returns trimmed ATX heading text with its line', () => {
    const lines = Markdown.proseLines('# One\ntext\n##   Two   \n###### Six #');

    Vitest.expect(Markdown.headings(lines)).toStrictEqual([
      { line: 1, text: 'One' },
      { line: 3, text: 'Two' },
      { line: 4, text: 'Six' },
    ]);
  });
});

Vitest.describe('Markdown.links', () => {
  Vitest.it('reads inline link targets with their line', () => {
    const lines = Markdown.proseLines('see [a](./a.md) and\n[b](../b.md#sec "title")');

    Vitest.expect(Markdown.links(lines)).toStrictEqual([
      { line: 1, target: './a.md' },
      { line: 2, target: '../b.md#sec' },
    ]);
  });

  Vitest.it('ignores links written inside inline code', () => {
    const lines = Markdown.proseLines('use `[x](missing.md)` but [y](y.md)');

    Vitest.expect(Markdown.links(lines)).toStrictEqual([{ line: 1, target: 'y.md' }]);
  });
});

Vitest.describe('Markdown.localPath', () => {
  Vitest.it('skips http, https, mailto and pure anchors', () => {
    Vitest.expect(Markdown.localPath('https://example.com/a.md')).toBeUndefined();
    Vitest.expect(Markdown.localPath('http://example.com')).toBeUndefined();
    Vitest.expect(Markdown.localPath('mailto:someone@example.com')).toBeUndefined();
    Vitest.expect(Markdown.localPath('#section')).toBeUndefined();
    Vitest.expect(Markdown.localPath('')).toBeUndefined();
  });

  Vitest.it('strips the fragment from a local link', () => {
    Vitest.expect(Markdown.localPath('./a.md#part')).toBe('./a.md');
    Vitest.expect(Markdown.localPath('a.md')).toBe('a.md');
  });
});

Vitest.describe('Markdown.resolveFrom', () => {
  Vitest.it('resolves a relative link from the directory of the file that holds it', () => {
    Vitest.expect(Markdown.resolveFrom('packages/x/wiki/index.md', './a.md')).toBe(
      'packages/x/wiki/a.md',
    );
    Vitest.expect(Markdown.resolveFrom('wiki/index.md', '../README.md')).toBe('README.md');
  });

  Vitest.it('resolves a leading slash from the repo root', () => {
    Vitest.expect(Markdown.resolveFrom('wiki/index.md', '/AGENTS.md')).toBe('AGENTS.md');
  });

  Vitest.it('keeps a climb above the repo root visible so existence fails', () => {
    Vitest.expect(Markdown.resolveFrom('index.md', '../outside.md')).toBe('../outside.md');
    Vitest.expect(Markdown.resolveFrom('wiki/index.md', '../../outside.md')).toBe('../outside.md');
  });
});
