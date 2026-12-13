import * as Vitest from '@effect/vitest';
import * as Config from '../index.js';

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

Vitest.describe('Config.copyProblem', () => {
  Vitest.it('accepts safe copy entries and a config without copy', () => {
    Vitest.expect(
      Config.copyProblem({ copy: ['.env'], setup: [['bun', 'install']] }),
    ).toBeUndefined();
    Vitest.expect(Config.copyProblem({})).toBeUndefined();
  });

  Vitest.it('names the first unsafe copy entry', () => {
    Vitest.expect(Config.copyProblem({ copy: ['.env', '../x', '/etc'] })).toBe(
      'copy entry "../x": path escapes the worktree',
    );
  });
});
