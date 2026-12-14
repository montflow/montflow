import { describe, expect, it } from 'vitest';
import { Rule, invocationOf, reconcile, ruleBlock } from '../agents.ts';

const block = ruleBlock('mf');

describe('setup/agents', () => {
  it('uses mf from either flake form, else the package manager', () => {
    expect(invocationOf('{ mf = pkgs.writeShellScriptBin "mf" "exec mf"; }', 'npm')).toBe('mf');
    expect(invocationOf('writeShellApplication { name = "mf"; text = ""; }', 'bun')).toBe('mf');
    expect(invocationOf('{ outputs = { self }: { }; }', 'bun')).toBe('bun run mf');
    expect(invocationOf(undefined, 'npm')).toBe('npm exec -- mf');
  });

  it('appends the section after one blank line, also to text without a final newline', () => {
    expect(reconcile(undefined, block)).toEqual(Rule.missing({ text: `${block}\n` }));
    expect(reconcile('', block)).toEqual(Rule.missing({ text: `${block}\n` }));
    expect(reconcile('# Notes', block)).toEqual(Rule.missing({ text: `# Notes\n\n${block}\n` }));
  });

  it('replaces a stale section in place and keeps the bytes around it', () => {
    const stale = '<!-- montflow setup -->\nold\n<!-- /montflow setup -->';

    expect(reconcile(`# A\n${stale}`, block)).toEqual(Rule.stale({ text: `# A\n${block}` }));
    expect(reconcile(`${stale}\n\n## B  \n`, block)).toEqual(
      Rule.stale({ text: `${block}\n\n## B  \n` }),
    );
  });

  it('converges: the text it writes reconciles as current', () => {
    for (const before of [
      undefined,
      '# Notes',
      '<!-- montflow setup -->\n<!-- /montflow setup -->',
    ]) {
      const written = Rule.$match(reconcile(before, block), {
        current: () => undefined,
        missing: ({ text }) => text,
        stale: ({ text }) => text,
        unclosed: () => undefined,
      });

      expect(reconcile(written, block)).toEqual(Rule.current());
    }
  });

  it('refuses an opening marker without a closing one', () => {
    for (const before of [
      '<!-- montflow setup -->\n## Montflow\n',
      '<!-- /montflow setup -->\n<!-- montflow setup -->\n',
    ])
      expect(Rule.$is('unclosed')(reconcile(before, block))).toBe(true);
  });
});
