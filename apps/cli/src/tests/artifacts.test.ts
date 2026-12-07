import { NodeServices } from '@effect/platform-node';
import { Effect } from 'effect';
import { describe, expect, it } from 'vitest';
import { checkText, domainCommands } from '../artifacts/check.ts';
import { extractInvocations } from '../artifacts/extract.ts';

const commands = domainCommands();

const check = (text: string) =>
  checkText('ARTIFACT.md', text, commands).pipe(
    Effect.provide(NodeServices.layer),
    Effect.runPromise,
  );

describe('artifacts/extract', () => {
  it('reads inline code and fenced lines, never prose', () => {
    const text = [
      'Run mf skills verify in prose.',
      'Use `mf skills list --verbose` here.',
      '```sh',
      '$ mf prompts doctor --check  # report only',
      'cd x && mf mode pr template | head',
      '```',
    ].join('\n');

    expect(extractInvocations(text).map((found) => [found.line, found.variants])).toEqual([
      [2, [['list', '--verbose']]],
      [4, [['doctor', '--check']]],
      [5, [['pr', 'template']]],
    ]);
  });

  it('skips mf without a domain and mf not at a command position', () => {
    expect(extractInvocations('`mf <domain> verify` and `see mf skills list`')).toEqual([]);
  });

  it('expands bracket alternatives and stops at an ellipsis', () => {
    const [found] = extractInvocations(
      '`mf mode issue create --title <t> [--body <b>|--body-file <f>] [key=value ...]`',
    );

    expect(found?.variants).toEqual([
      ['issue', 'create', '--title', '<t>', '--body', '<b>', 'key=value'],
      ['issue', 'create', '--title', '<t>', '--body-file', '<f>', 'key=value'],
    ]);
  });

  it('joins fenced lines that end in a backslash', () => {
    const [found] = extractInvocations('```\nmf skills sync \\\n  --check\n```');

    expect(found?.variants).toEqual([['sync', '--check']]);
  });
});

describe('artifacts/check', () => {
  it('passes commands that parse, with placeholders and missing values', async () => {
    const findings = await check(
      [
        '`mf skills verify <name> --dir <root>`',
        '`mf mode dispatch <role> --seat <n> --brief <file>`',
        '`mf references show`',
        '`mf skills list --fields`',
        '`mf principles a,b`',
      ].join('\n'),
    );

    expect(findings).toEqual([]);
  });

  it('fails an unknown subcommand, an unknown flag, and a bad flag value', async () => {
    const findings = await check(
      [
        '`mf skills bogus`',
        '`mf skills list --bogus`',
        '`mf mode dispatch <role> --seat two`',
      ].join('\n'),
    );

    expect(findings.map((finding) => [finding.line, finding.command])).toEqual([
      [1, 'mf skills bogus'],
      [2, 'mf skills list --bogus'],
      [3, 'mf mode dispatch <role> --seat two'],
    ]);
    expect(findings[1]?.reason).toContain('--bogus');
  });

  it('fails a placeholder in a subcommand slot', async () => {
    const findings = await check('`mf skills <subcommand>`');

    expect(findings).toHaveLength(1);
  });
});
