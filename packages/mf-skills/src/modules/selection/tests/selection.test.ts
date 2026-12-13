import * as Vitest from '@effect/vitest';
import * as Selection from '../index.js';

const EFFECT = { name: 'effect', groups: ['effect', 'typescript'] };

const STRUCTS = { name: 'mf-typescript-structs', groups: ['typescript'] };

const GIT = { name: 'planning-git-commits', groups: ['git'] };

Vitest.describe('Selection.matches', () => {
  Vitest.it('matches an exact name, a glob, and a group', () => {
    Vitest.expect(Selection.matches('effect', EFFECT)).toBe(true);
    Vitest.expect(Selection.matches('mf-typescript-*', STRUCTS)).toBe(true);
    Vitest.expect(Selection.matches('group:effect', EFFECT)).toBe(true);
    Vitest.expect(Selection.matches('group:effect', STRUCTS)).toBe(false);
    Vitest.expect(Selection.matches('effect', STRUCTS)).toBe(false);
  });
});

Vitest.describe('Selection.verdictOf', () => {
  Vitest.it('selects every skill when the config says nothing', () => {
    Vitest.expect(Selection.verdictOf({}, EFFECT)).toBe('selected');
  });

  Vitest.it('selects only what include names', () => {
    const config = { include: ['group:git'] };
    Vitest.expect(Selection.verdictOf(config, GIT)).toBe('selected');
    Vitest.expect(Selection.verdictOf(config, EFFECT)).toBe('not-included');
  });

  Vitest.it('excludes a skill both lists match', () => {
    const config = { include: ['group:typescript'], exclude: ['group:effect'] };
    Vitest.expect(Selection.verdictOf(config, STRUCTS)).toBe('selected');
    Vitest.expect(Selection.verdictOf(config, EFFECT)).toBe('excluded');
  });
});

Vitest.describe('Selection.candidateOf', () => {
  Vitest.it('reads the groups frontmatter, and none from a missing file', () => {
    const markdown = '---\nname: effect\ngroups:\n  - effect\n  - typescript\n---\n\nBody.\n';
    Vitest.expect(Selection.candidateOf('effect', markdown)).toStrictEqual(EFFECT);
    Vitest.expect(Selection.candidateOf('gone', undefined)).toStrictEqual({
      name: 'gone',
      groups: [],
    });
  });
});

Vitest.describe('Selection.unmatchedSelectors', () => {
  Vitest.it('warns once per selector that matches no skill', () => {
    const config = { include: ['group:git', 'mf-mode'], exclude: ['group:nope', 'effect'] };

    Vitest.expect(Selection.unmatchedSelectors(config, [EFFECT, GIT])).toStrictEqual([
      'skills.include selector "mf-mode" matches no standalone skill',
      'skills.exclude selector "group:nope" matches no standalone skill',
    ]);
  });
});

Vitest.describe('Selection.isEjected', () => {
  Vitest.it('names the skills the repo owns', () => {
    Vitest.expect(Selection.isEjected({ eject: ['effect'] }, 'effect')).toBe(true);
    Vitest.expect(Selection.isEjected({}, 'effect')).toBe(false);
  });
});
