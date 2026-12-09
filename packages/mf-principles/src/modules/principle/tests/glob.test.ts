import * as Vitest from '@effect/vitest';
import * as Principle from '../index.js';

Vitest.describe('Principle.matchesGlob', () => {
  Vitest.it('matches the whole name, with * for any run and ? for one character', () => {
    Vitest.expect(Principle.matchesGlob('*', 'alpha')).toBe(true);
    Vitest.expect(Principle.matchesGlob('al*', 'alpha')).toBe(true);
    Vitest.expect(Principle.matchesGlob('*ha', 'alpha')).toBe(true);
    Vitest.expect(Principle.matchesGlob('a*a', 'aa')).toBe(true);
    Vitest.expect(Principle.matchesGlob('?lpha', 'alpha')).toBe(true);
    Vitest.expect(Principle.matchesGlob('alph?', 'alpha')).toBe(true);
    Vitest.expect(Principle.matchesGlob('?', 'ab')).toBe(false);
    Vitest.expect(Principle.matchesGlob('alp', 'alpha')).toBe(false);
    Vitest.expect(Principle.matchesGlob('pha', 'alpha')).toBe(false);
  });

  Vitest.it('treats every other character literally and case-sensitively', () => {
    Vitest.expect(Principle.matchesGlob('ALPHA', 'alpha')).toBe(false);
    Vitest.expect(Principle.matchesGlob('a.pha', 'alpha')).toBe(false);
    Vitest.expect(Principle.matchesGlob('a.pha', 'a.pha')).toBe(true);
    Vitest.expect(Principle.matchesGlob('a+', 'a+')).toBe(true);
    Vitest.expect(Principle.matchesGlob('a+', 'aa')).toBe(false);
    Vitest.expect(Principle.matchesGlob('(a)', '(a)')).toBe(true);
    Vitest.expect(Principle.matchesGlob('a\\b', 'a\\b')).toBe(true);
  });
});
