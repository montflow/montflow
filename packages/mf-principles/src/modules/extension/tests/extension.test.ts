import * as Vitest from '@effect/vitest';
import * as Extension from '../index.js';

const PRINCIPLE: Extension.Kind = { noun: 'principle', lists: [] };

const ALPHA = '---\nname: alpha\ndescription: "Apply when alpha."\n---\n\n# Alpha\n\nBody A.\n';

const BETA = '---\nname: beta\ndescription: "Apply when beta."\n---\n\n# Beta\n\nBody B.\n';

const shipped: ReadonlyArray<Extension.RawEntry> = [
  { name: 'alpha', raw: ALPHA },
  { name: 'beta', raw: BETA },
];

Vitest.describe('Extension.provenance', () => {
  Vitest.it('names the source in one line', () => {
    Vitest.expect(Extension.provenance({ kind: 'shipped' }, 'alpha')).toBe('source=shipped');
    Vitest.expect(Extension.provenance({ kind: 'extension', mode: 'adds' }, 'mine')).toBe(
      'source=extension',
    );
    Vitest.expect(Extension.provenance({ kind: 'extension', mode: 'replaces' }, 'beta')).toBe(
      'source=extension replaces=beta',
    );
    Vitest.expect(
      Extension.provenance({ kind: 'extension', mode: 'extends', target: 'alpha' }, 'mine'),
    ).toBe('source=extension extends=alpha');
  });
});

Vitest.describe('Extension.resolve', () => {
  Vitest.it('passes the shipped store through unchanged when there are no extensions', () => {
    Vitest.expect(Extension.resolve(shipped, [], PRINCIPLE)).toStrictEqual({
      entries: [
        { name: 'alpha', source: { kind: 'shipped' }, text: ALPHA },
        { name: 'beta', source: { kind: 'shipped' }, text: BETA },
      ],
      issues: [],
    });
  });

  Vitest.it('replaces a shipped entry of the same name and adds a new one, bytes unchanged', () => {
    const mine = '---\nname: beta\ndescription: "Apply when ours."\n---\n\n# Ours\n\nDo.\n';
    const added = '---\nname: zeta\ndescription: "Apply when new."\n---\n\n# Zeta\n\nDo.\n';

    const { entries, issues } = Extension.resolve(
      shipped,
      [
        { name: 'beta', raw: mine },
        { name: 'zeta', raw: added },
      ],
      PRINCIPLE,
    );

    Vitest.expect(issues).toStrictEqual([]);
    Vitest.expect(entries).toStrictEqual([
      { name: 'alpha', source: { kind: 'shipped' }, text: ALPHA },
      { name: 'beta', source: { kind: 'extension', mode: 'replaces' }, text: mine },
      { name: 'zeta', source: { kind: 'extension', mode: 'adds' }, text: added },
    ]);
  });

  Vitest.it('extends appends body under Local additions and drops unknown extra lists', () => {
    const extension = '---\nname: alpha\nextends: alpha\nskills:\n  - a\n---\n\n- Local rule.\n';
    const { entries } = Extension.resolve(shipped, [{ name: 'alpha', raw: extension }], PRINCIPLE);
    Vitest.expect(entries[0]).toStrictEqual({
      name: 'alpha',
      source: { kind: 'extension', mode: 'extends', target: 'alpha' },
      text: '---\nname: alpha\ndescription: "Apply when alpha."\n---\n\n# Alpha\n\nBody A.\n\n## Local additions\n\n- Local rule.\n',
    });
  });

  Vitest.it('extends with empty body omits Local additions and takes custom description', () => {
    const extension = '---\nname: alpha\nextends: alpha\ndescription: Apply when ours.\n---\n';
    const { entries } = Extension.resolve(shipped, [{ name: 'alpha', raw: extension }], PRINCIPLE);
    Vitest.expect(entries[0]?.text).toBe(
      '---\nname: alpha\ndescription: "Apply when ours."\n---\n\n# Alpha\n\nBody A.\n',
    );
  });

  Vitest.it('reports an extends that names no shipped entry and leaves it out', () => {
    const { entries, issues } = Extension.resolve(
      shipped,
      [
        { name: 'alpha', raw: '---\nname: alpha\nextends: ghost\n---\n\nMore.\n' },
        { name: 'listed', raw: '---\nname: listed\nextends:\n  - alpha\n---\n' },
      ],
      PRINCIPLE,
    );

    Vitest.expect(entries.map((entry) => [entry.name, entry.source.kind])).toStrictEqual([
      ['alpha', 'shipped'],
      ['beta', 'shipped'],
    ]);
    Vitest.expect(issues).toStrictEqual([
      {
        name: 'alpha',
        field: 'extends',
        message: "Must name a shipped principle; 'ghost' is not one.",
      },
      { name: 'listed', field: 'extends', message: 'Must name one shipped principle.' },
    ]);
  });

  Vitest.it('an extension with no readable frontmatter replaces, so verify sees its bytes', () => {
    const { entries } = Extension.resolve(
      shipped,
      [{ name: 'alpha', raw: '# no frontmatter\n' }],
      PRINCIPLE,
    );

    Vitest.expect(entries[0]).toStrictEqual({
      name: 'alpha',
      source: { kind: 'extension', mode: 'replaces' },
      text: '# no frontmatter\n',
    });
  });
});
