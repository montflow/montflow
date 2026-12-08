import * as Vitest from '@effect/vitest';
import { Effect, Exit } from 'effect';
import * as Config from '../index.js';

const parse = (raw: string) => Effect.exit(Config.parseConfig(raw)).pipe(Effect.runSync);

Vitest.describe('Config.pathProblem', () => {
  Vitest.it('accepts worktree-relative paths and globs', () => {
    Vitest.expect(Config.pathProblem('.env')).toBeUndefined();
    Vitest.expect(Config.pathProblem('apps/*/.env.local')).toBeUndefined();
  });

  Vitest.it('rejects empty, absolute, escaping, and git-internal paths', () => {
    Vitest.expect(Config.pathProblem('')).toBe('empty path');
    Vitest.expect(Config.pathProblem('/etc/passwd')).toBe('absolute path');
    Vitest.expect(Config.pathProblem('../outside')).toBe('path escapes the worktree');
    Vitest.expect(Config.pathProblem('.git/config')).toBe('git internals are never copied');
  });
});

Vitest.describe('Config.parseConfig', () => {
  Vitest.it('decodes copy and setup', () => {
    const exit = parse('{"copy":[".env"],"setup":[["bun","install"]]}');

    Vitest.expect(Exit.isSuccess(exit)).toBe(true);
  });

  Vitest.it('fails with the first unsafe copy entry', () => {
    const exit = parse('{"copy":[".env","../x"]}');

    Vitest.expect(Exit.isFailure(exit)).toBe(true);
    Vitest.expect(String(exit)).toContain('path escapes the worktree');
  });

  Vitest.it('fails on an empty setup argv', () => {
    const exit = parse('{"setup":[[]]}');

    Vitest.expect(String(exit)).toContain('setup step 0 is an empty argv');
  });
});
