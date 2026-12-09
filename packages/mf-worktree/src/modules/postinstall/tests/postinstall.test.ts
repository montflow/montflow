import * as Vitest from '@effect/vitest';
import * as Postinstall from '../index.js';

Vitest.describe('Postinstall.runsSnatch', () => {
  Vitest.it('detects mf worktree snatch as a whole command, not a substring of another', () => {
    Vitest.expect(Postinstall.runsSnatch('bun run mf worktree snatch')).toBe(true);
    Vitest.expect(Postinstall.runsSnatch('a && bun run mf worktree snatch && b')).toBe(true);
    Vitest.expect(Postinstall.runsSnatch('bun run mf worktree snatchy')).toBe(false);
    Vitest.expect(Postinstall.runsSnatch('bun run mf worktree verify')).toBe(false);
    Vitest.expect(Postinstall.runsSnatch(undefined)).toBe(false);
  });
});

Vitest.describe('Postinstall.withSnatch', () => {
  Vitest.it('appends the snatch after existing commands and keeps them', () => {
    Vitest.expect(Postinstall.withSnatch('lefthook install')).toBe(
      `lefthook install && ${Postinstall.SNATCH_COMMAND}`,
    );
  });

  Vitest.it('uses the snatch alone when there is no postinstall', () => {
    Vitest.expect(Postinstall.withSnatch(undefined)).toBe(Postinstall.SNATCH_COMMAND);
  });

  Vitest.it('leaves a script that already runs snatch unchanged', () => {
    const script = `lefthook install && ${Postinstall.SNATCH_COMMAND}`;

    Vitest.expect(Postinstall.withSnatch(script)).toBe(script);
  });
});
