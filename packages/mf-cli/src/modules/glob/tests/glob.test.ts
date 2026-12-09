import * as Vitest from '@effect/vitest';
import * as Glob from '../index.js';

Vitest.describe('Glob.matchesGlob', () => {
  Vitest.it('matches the whole name, with * for any run and ? for one character', () => {
    Vitest.expect(Glob.matchesGlob('*', 'alpha')).toBe(true);
    Vitest.expect(Glob.matchesGlob('al*', 'alpha')).toBe(true);
    Vitest.expect(Glob.matchesGlob('*ha', 'alpha')).toBe(true);
    Vitest.expect(Glob.matchesGlob('a*a', 'aa')).toBe(true);
    Vitest.expect(Glob.matchesGlob('?lpha', 'alpha')).toBe(true);
    Vitest.expect(Glob.matchesGlob('alph?', 'alpha')).toBe(true);
    Vitest.expect(Glob.matchesGlob('?', 'ab')).toBe(false);
    Vitest.expect(Glob.matchesGlob('alp', 'alpha')).toBe(false);
    Vitest.expect(Glob.matchesGlob('pha', 'alpha')).toBe(false);
  });

  Vitest.it('treats every other character literally and case-sensitively', () => {
    Vitest.expect(Glob.matchesGlob('ALPHA', 'alpha')).toBe(false);
    Vitest.expect(Glob.matchesGlob('a.pha', 'alpha')).toBe(false);
    Vitest.expect(Glob.matchesGlob('a.pha', 'a.pha')).toBe(true);
    Vitest.expect(Glob.matchesGlob('a+', 'a+')).toBe(true);
    Vitest.expect(Glob.matchesGlob('a+', 'aa')).toBe(false);
    Vitest.expect(Glob.matchesGlob('(a)', '(a)')).toBe(true);
    Vitest.expect(Glob.matchesGlob('a\\b', 'a\\b')).toBe(true);
  });
});
