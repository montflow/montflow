import * as Vitest from '@effect/vitest';
import { Effect } from 'effect';
import * as Playbook from '../index.js';

const file = (frontmatter: string, body: string): string => `---\n${frontmatter}\n---\n\n${body}`;

const GOOD_FM = 'name: demo\ndescription: Do the demo.';

const GOOD_BODY = '# Demo\n\nFraming.\n\n1. Step one.\n2. Step two.\n\n## Reply\n\nWhat changed.\n';

const AUDIT_SCRIPT = '.agents/skills/mf-mode/scripts/worktree-audit.sh';

const WATCH_SCRIPT = '.agents/skills/mf-mode/scripts/watch-pr/watch-pr';

const REFERENCES: Playbook.References = {
  root: '/ws',
  skills: new Set(['mf-mode-why']),
  principles: new Set(['fix-root-causes']),
  traits: new Set(['service-retries']),
  playbooks: new Set(['demo', 'opening-a-pr', 'a', 'b', 'c']),
  scripts: new Set([AUDIT_SCRIPT, WATCH_SCRIPT]),
};

const messages = (result: Playbook.VerifyResult): ReadonlyArray<string> =>
  result.issues.map((issue) => `${issue.severity ?? 'error'} ${issue.field}: ${issue.message}`);

Vitest.describe('Playbook.verifyFile', () => {
  Vitest.it('passes a well-formed playbook with numbered steps or a rule list', () => {
    Vitest.expect(Playbook.verifyFile('demo', file(GOOD_FM, GOOD_BODY))).toStrictEqual({
      valid: true,
      issues: [],
    });
    Vitest.expect(
      Playbook.verifyFile('demo', file(GOOD_FM, '# Demo\n\nFraming.\n\n- Rule.\n')).issues,
    ).toStrictEqual([]);
  });

  Vitest.it('accepts optional kind values and rejects invalid ones', () => {
    for (const kind of Playbook.KINDS) {
      const result = Playbook.verifyFile('demo', file(`${GOOD_FM}\nkind: ${kind}`, GOOD_BODY));
      Vitest.expect(result).toStrictEqual({ valid: true, issues: [] });
    }

    const invalid = Playbook.verifyFile('demo', file(`${GOOD_FM}\nkind: unknown`, GOOD_BODY));
    Vitest.expect(invalid.valid).toBe(false);
    Vitest.expect(messages(invalid)).toStrictEqual([
      'error kind: Must be one of: primitive, execution, entry.',
    ]);
    const listKind = Playbook.verifyFile('demo', file(`${GOOD_FM}\nkind:\n  - entry`, GOOD_BODY));
    Vitest.expect(listKind.valid).toBe(false);
    Vitest.expect(messages(listKind)).toStrictEqual([
      'error kind: Must be one of: primitive, execution, entry.',
    ]);
  });

  Vitest.it('fails a missing frontmatter block or an unreadable line', () => {
    Vitest.expect(Playbook.verifyFile('demo', GOOD_BODY).issues[0]?.field).toBe('frontmatter');
    Vitest.expect(
      messages(Playbook.verifyFile('demo', file(`${GOOD_FM}\n???`, GOOD_BODY))),
    ).toStrictEqual(['error frontmatter: Line 4 is not a `key: value` pair or list item.']);
  });

  Vitest.it('fails a bad or mismatched name and an empty description', () => {
    Vitest.expect(messages(Playbook.verifyFile('other', file(GOOD_FM, GOOD_BODY)))).toStrictEqual([
      "error name: Must match the directory name 'other'.",
    ]);
    Vitest.expect(
      Playbook.verifyFile('Bad_Name', file('name: Bad_Name\ndescription: x', GOOD_BODY)).valid,
    ).toBe(false);
    Vitest.expect(
      messages(Playbook.verifyFile('demo', file('name: demo\ndescription: ""', GOOD_BODY))),
    ).toStrictEqual(['error description: Required frontmatter field is missing or empty.']);
  });

  Vitest.it('requires exactly one H1 and a body after it', () => {
    Vitest.expect(messages(Playbook.verifyFile('demo', file(GOOD_FM, '1. Step.\n')))).toStrictEqual(
      ['error body: Missing `# Title` heading.'],
    );
    Vitest.expect(
      messages(Playbook.verifyFile('demo', file(GOOD_FM, '# A\n\n1. Step.\n\n# B\n'))),
    ).toStrictEqual(['error body: Expected one `# Title` heading, found 2.']);
    Vitest.expect(messages(Playbook.verifyFile('demo', file(GOOD_FM, '# A\n')))).toStrictEqual([
      'error body: Empty body after the `# Title` heading.',
    ]);
  });

  Vitest.it('treats `## Reply` as optional but never empty', () => {
    const noReply = file(GOOD_FM, '# Demo\n\n1. Step.\n');
    Vitest.expect(Playbook.verifyFile('demo', noReply).issues).toStrictEqual([]);
    const emptyReply = file(GOOD_FM, '# Demo\n\n1. Step.\n\n## Reply\n\n## Notes\n\nx\n');
    Vitest.expect(messages(Playbook.verifyFile('demo', emptyReply))).toStrictEqual([
      'error body: Empty `## Reply` section.',
    ]);
  });

  Vitest.it('ignores list items and headings inside code fences', () => {
    const fenced = file(
      GOOD_FM,
      '# Demo\n\nFraming.\n\n```md\n# Not a title\n1. not a step\n```\n',
    );

    Vitest.expect(messages(Playbook.verifyFile('demo', fenced))).toStrictEqual([
      'warning body: No list item: number the steps (`1.`) or list the rules (`-`).',
    ]);
  });

  Vitest.it('closes a tilde fence only with a tilde fence', () => {
    const body = '# Real\n\n~~~md\n# Hidden\n## Reply\n~~~\n\n1. Step.\n';

    Vitest.expect(Playbook.titlesOf(body)).toStrictEqual(['Real']);
    Vitest.expect(Playbook.replyOf(body)).toBeUndefined();
    Vitest.expect(Playbook.hasListItem(body)).toBe(true);
  });

  Vitest.it('hides everything after an unterminated fence', () => {
    const body = '# Real\n\n```md\n# Hidden\n1. hidden step\n';

    Vitest.expect(Playbook.titlesOf(body)).toStrictEqual(['Real']);
    Vitest.expect(Playbook.hasListItem(body)).toBe(false);
  });

  Vitest.it('resolves every reference list and names each missing entry', () => {
    const refs = file(
      `${GOOD_FM}\nskills:\n  - mf-mode-why\n  - ghost-skill\nprinciples:\n  - fix-root-causes\n  - ghost-principle\ntraits:\n  - service-retries\n  - ghost-trait\nplaybooks:\n  - opening-a-pr\n  - ghost-playbook`,
      GOOD_BODY,
    );

    Vitest.expect(messages(Playbook.verifyFile('demo', refs, REFERENCES))).toStrictEqual([
      "error skills: Skill 'ghost-skill' does not exist at /ws/.agents/skills/ghost-skill/SKILL.md.",
      "error principles: Principle 'ghost-principle' does not exist at /ws/.agents/@montflow/principles/ghost-principle/PRINCIPLE.md.",
      "error traits: Trait 'ghost-trait' does not exist at /ws/.agents/traits/ghost-trait.md.",
      "error playbooks: Playbook 'ghost-playbook' does not exist at /ws/.agents/@montflow/playbooks/ghost-playbook/PLAYBOOK.md.",
    ]);
    Vitest.expect(Playbook.verifyFile('demo', refs).valid).toBe(true);
  });

  Vitest.it(
    'warns (and stays valid) when principles store is not installed and principles are referenced',
    () => {
      const refs = file(`${GOOD_FM}\nprinciples:\n  - fix-root-causes\n  - another`, GOOD_BODY);
      const noPrinciples: Playbook.References = { ...REFERENCES, principles: undefined };
      const result = Playbook.verifyFile('demo', refs, noPrinciples);
      Vitest.expect(result.valid).toBe(true);
      Vitest.expect(Playbook.errorCount(result.issues)).toBe(0);
      Vitest.expect(Playbook.warningCount(result.issues)).toBe(1);
      Vitest.expect(messages(result)).toStrictEqual([
        'warning principles: Principles store not installed (.agents/@montflow/principles); skipping principle reference resolution.',
      ]);
      // No principles declared -> no warning at all.
      Vitest.expect(
        Playbook.verifyFile('demo', file(GOOD_FM, GOOD_BODY), noPrinciples),
      ).toStrictEqual({ valid: true, issues: [] });
    },
  );

  Vitest.it('detects direct and transitive DAG cycles in playbooks references', () => {
    // Direct self-cycle (even without a graph).
    const selfRef = file(`${GOOD_FM}\nplaybooks:\n  - demo`, GOOD_BODY);
    const selfResult = Playbook.verifyFile('demo', selfRef, REFERENCES);
    Vitest.expect(selfResult.valid).toBe(false);
    Vitest.expect(messages(selfResult)).toStrictEqual([
      'error playbooks: Circular playbook reference: demo -> demo.',
    ]);

    // Transitive 3-node cycle: a -> b -> c -> a.
    const graph = new Map<string, ReadonlyArray<string>>([
      ['a', ['b']],
      ['b', ['c']],
      ['c', ['a']],
      ['demo', ['a']],
    ]);

    const refsWithGraph: Playbook.References = { ...REFERENCES, playbookGraph: graph };
    const aFile = file('name: a\ndescription: A.\nplaybooks:\n  - b', GOOD_BODY);
    const aResult = Playbook.verifyFile('a', aFile, refsWithGraph);
    Vitest.expect(aResult.valid).toBe(false);
    Vitest.expect(messages(aResult)).toStrictEqual([
      'error playbooks: Circular playbook reference: a -> b -> c -> a.',
    ]);

    // A playbook pointing into a separate cycle does not hang and is not itself cyclic.
    const entryFile = file(`${GOOD_FM}\nplaybooks:\n  - a`, GOOD_BODY);
    const entryResult = Playbook.verifyFile('demo', entryFile, refsWithGraph);
    Vitest.expect(entryResult.valid).toBe(true);

    // Acyclic diamond: a -> b, a -> c, b -> demo, c -> demo.
    const dag = new Map<string, ReadonlyArray<string>>([
      ['a', ['b', 'c']],
      ['b', ['demo']],
      ['c', ['demo']],
      ['demo', []],
    ]);

    const dagResult = Playbook.verifyFile(
      'a',
      file('name: a\ndescription: A.\nplaybooks:\n  - b\n  - c', GOOD_BODY),
      { ...REFERENCES, playbookGraph: dag },
    );

    Vitest.expect(dagResult.valid).toBe(true);
  });

  Vitest.it('fails a reference field written as a scalar', () => {
    Vitest.expect(
      messages(Playbook.verifyFile('demo', file(`${GOOD_FM}\nskills: one`, GOOD_BODY), REFERENCES)),
    ).toStrictEqual(['error skills: Must be a YAML list of names.']);
  });

  Vitest.it('accepts installed script paths alone or inside inline commands', () => {
    const scripts = file(
      GOOD_FM,
      `# Demo\n\n1. Run \`${AUDIT_SCRIPT}\` or \`bash ${WATCH_SCRIPT} --status-only\`.\n`,
    );

    Vitest.expect(Playbook.verifyFile('demo', scripts, REFERENCES).issues).toStrictEqual([]);
  });

  Vitest.it('fails unanchored and missing script paths', () => {
    const scripts = file(
      GOOD_FM,
      '# Demo\n\n1. Run `scripts/worktree-audit.sh [-b <ref>]` and `.agents/skills/mf-mode/scripts/missing.sh`.\n',
    );

    const result = Playbook.verifyFile('demo', scripts, REFERENCES);
    Vitest.expect(result.valid).toBe(false);
    Vitest.expect(messages(result)).toStrictEqual([
      "error scripts: Anchor 'scripts/worktree-audit.sh' at .agents/skills/<skill>/scripts/.",
      "error scripts: Script '.agents/skills/mf-mode/scripts/missing.sh' does not exist at /ws/.agents/skills/mf-mode/scripts/missing.sh.",
    ]);
  });
});

Vitest.describe('Playbook.formatForDisplay', () => {
  Vitest.it('strips frontmatter and omits footer when all reference lists are empty', () => {
    const text = file(GOOD_FM, '# Demo\n\n1. Step.\n');
    Vitest.expect(Playbook.formatForDisplay(new Map([['demo', text]]), ['demo'])).toBe(
      '# Demo\n\n1. Step.\n',
    );
  });

  Vitest.it('appends the required-context footer with only non-empty reference bullets', () => {
    const allRefs = file(
      `${GOOD_FM}\nkind: entry\nprinciples:\n  - p1\n  - p2\nskills:\n  - s1\n  - s2\nplaybooks:\n  - pb1\n  - pb2`,
      '# Demo\n\n1. Step.\n',
    );

    const texts = new Map([
      ['demo', allRefs],
      ['pb1', file('name: pb1\ndescription: One.', '# One\n')],
      ['pb2', file('name: pb2\ndescription: Two.', '# Two\n')],
    ]);

    Vitest.expect(Playbook.formatForDisplay(texts, ['demo'])).toBe(
      [
        '# Demo',
        '',
        '1. Step.',
        '',
        '---',
        'Make sure you have in context:',
        '- principles: p1, p2',
        '  Run: mf principles p1,p2',
        '- skills: s1, s2',
        '  Run: mf skills show s1',
        '  Run: mf skills show s2',
        '- playbooks: pb1, pb2',
        '  Run: mf playbooks pb1,pb2',
        '',
      ].join('\n'),
    );

    const skillsOnly = file(`${GOOD_FM}\nskills:\n  - s1`, '# Demo\n\n1. Step.\n');
    Vitest.expect(Playbook.formatForDisplay(new Map([['demo', skillsOnly]]), ['demo'])).toBe(
      [
        '# Demo',
        '',
        '1. Step.',
        '',
        '---',
        'Make sure you have in context:',
        '- skills: s1',
        '  Run: mf skills show s1',
        '',
      ].join('\n'),
    );
  });

  Vitest.it(
    'appends mf traits evaluate at the end of the footer only when traitsInstalled is true',
    () => {
      const withTraits = file(
        `${GOOD_FM}\nskills:\n  - s1\ntraits:\n  - service-retries\n  - child-errors`,
        '# Demo\n\n1. Step.\n',
      );

      const noTraits = file(GOOD_FM, '# Demo\n\n1. Step.\n');

      // (a) traits installed + playbook declares traits
      const installedWithTraits = Playbook.formatForDisplay(
        new Map([['demo', withTraits]]),
        ['demo'],
        { traitsInstalled: true },
      );

      Vitest.expect(installedWithTraits).toBe(
        [
          '# Demo',
          '',
          '1. Step.',
          '',
          '---',
          'Make sure you have in context:',
          '- skills: s1',
          '  Run: mf skills show s1',
          '- traits: service-retries, child-errors',
          '  Before declaring this playbook done, run: mf traits evaluate --traits service-retries,child-errors --dir "$PWD"',
          '',
        ].join('\n'),
      );
      Vitest.expect(installedWithTraits).not.toContain('mf traits show');

      // (b) traits installed + playbook declares no traits
      const installedNoTraits = Playbook.formatForDisplay(new Map([['demo', noTraits]]), ['demo'], {
        traitsInstalled: true,
      });

      Vitest.expect(installedNoTraits).toBe(
        [
          '# Demo',
          '',
          '1. Step.',
          '',
          '---',
          'Make sure you have in context:',
          '- traits: all',
          '  Before declaring this playbook done, run: mf traits evaluate --dir "$PWD"',
          '',
        ].join('\n'),
      );
      Vitest.expect(installedNoTraits).not.toContain('mf traits show');

      // (c) traits not installed -> omits traits completion step even when playbook declares traits
      const notInstalled = Playbook.formatForDisplay(new Map([['demo', withTraits]]), ['demo'], {
        traitsInstalled: false,
      });

      Vitest.expect(notInstalled).toBe(
        [
          '# Demo',
          '',
          '1. Step.',
          '',
          '---',
          'Make sure you have in context:',
          '- skills: s1',
          '  Run: mf skills show s1',
          '',
        ].join('\n'),
      );
      Vitest.expect(notInstalled).not.toContain('mf traits evaluate');
      Vitest.expect(notInstalled).not.toContain('mf traits show');
    },
  );
});

Vitest.describe('Playbook.decodeFile', () => {
  Vitest.it.effect('decodes name, description, kind, title, and reference lists', () =>
    Effect.gen(function* () {
      const playbook = yield* Playbook.decodeFile(
        'demo',
        file(
          `${GOOD_FM}\nkind: execution\nprinciples:\n  - fix-root-causes\ntraits:\n  - service-retries`,
          GOOD_BODY,
        ),
      );

      Vitest.expect(playbook.title).toBe('Demo');
      Vitest.expect(playbook.kind).toBe('execution');
      Vitest.expect(playbook.principles).toStrictEqual(['fix-root-causes']);
      Vitest.expect(playbook.traits).toStrictEqual(['service-retries']);
      Vitest.expect(playbook.skills).toStrictEqual([]);
    }),
  );

  Vitest.it.effect('fails a file with no frontmatter', () =>
    Effect.gen(function* () {
      const failure = yield* Playbook.decodeFile('demo', '# Demo\n').pipe(Effect.flip);
      Vitest.expect(failure).toBe(`Malformed ${Playbook.FILE} in 'demo'.`);
    }),
  );
});
