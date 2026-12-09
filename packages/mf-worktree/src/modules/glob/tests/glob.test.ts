import * as Vitest from '@effect/vitest';
import * as Glob from '../index.js';

Vitest.describe('Glob.isGlob', () => {
  Vitest.it('treats only * and ? as glob syntax', () => {
    Vitest.expect(Glob.isGlob('.env.*')).toBe(true);
    Vitest.expect(Glob.isGlob('config/?.json')).toBe(true);
    Vitest.expect(Glob.isGlob('.env')).toBe(false);
  });
});

Vitest.describe('Glob.globToRegExp', () => {
  Vitest.it('keeps * and ? inside one path segment', () => {
    const re = Glob.globToRegExp('.env.*');

    Vitest.expect(re.test('.env.local')).toBe(true);
    Vitest.expect(re.test('.env')).toBe(false);
    Vitest.expect(re.test('apps/x/.env.local')).toBe(false);
    Vitest.expect(Glob.globToRegExp('a?.json').test('a1.json')).toBe(true);
    Vitest.expect(Glob.globToRegExp('a?.json').test('a/.json')).toBe(false);
  });

  Vitest.it('lets ** span segments, including zero of them', () => {
    const re = Glob.globToRegExp('**/.env.*');

    Vitest.expect(re.test('.env.local')).toBe(true);
    Vitest.expect(re.test('apps/web/.env.local')).toBe(true);
    Vitest.expect(re.test('apps/web/config.json')).toBe(false);
  });

  Vitest.it('escapes regular-expression characters in literal text', () => {
    Vitest.expect(Glob.globToRegExp('a+b.json').test('a+b.json')).toBe(true);
    Vitest.expect(Glob.globToRegExp('a+b.json').test('aab.json')).toBe(false);
  });
});
