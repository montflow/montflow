import * as Vitest from '@effect/vitest';
import * as Layout from '../index.js';

Vitest.describe('Layout.mainWorktree', () => {
  Vitest.it('picks <root>/main in a bare layout, not a linked agent worktree', () => {
    const porcelain = [
      'worktree /repo/.bare',
      'bare',
      '',
      'worktree /repo/.bare/.claude/worktrees/agent-1',
      'HEAD abc',
      'branch refs/heads/x',
      '',
      'worktree /repo/feat/1-thing',
      'HEAD def',
      '',
      'worktree /repo/main',
      'HEAD 123',
      'branch refs/heads/main',
      '',
    ].join('\n');

    Vitest.expect(Layout.mainWorktree(porcelain)).toBe('/repo/main');
  });

  Vitest.it('picks the first non-bare entry in a plain checkout', () => {
    const porcelain = [
      'worktree /src/project',
      'HEAD abc',
      'branch refs/heads/main',
      '',
      'worktree /src/project-feature',
      'HEAD def',
      '',
    ].join('\n');

    Vitest.expect(Layout.mainWorktree(porcelain)).toBe('/src/project');
  });

  Vitest.it('returns undefined when git lists nothing', () => {
    Vitest.expect(Layout.mainWorktree('')).toBeUndefined();
  });
});
