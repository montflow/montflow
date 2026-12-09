import * as Vitest from '@effect/vitest';
import * as Codex from '../index.js';

Vitest.describe('Codex.withCodexTrust', () => {
  Vitest.it('appends a trusted table for the worktree path', () => {
    const next = Codex.withCodexTrust('model = "x"\n', '/repo/feat/1-thing');

    Vitest.expect(next).toBe(
      'model = "x"\n\n[projects."/repo/feat/1-thing"]\ntrust_level = "trusted"\n',
    );
  });

  Vitest.it('keeps a blank line before the table when the file lacks a trailing newline', () => {
    const next = Codex.withCodexTrust('model = "x"', '/repo/feat/1-thing');

    Vitest.expect(next).toBe(
      'model = "x"\n\n[projects."/repo/feat/1-thing"]\ntrust_level = "trusted"\n',
    );
  });

  Vitest.it('returns undefined when the worktree already has its table', () => {
    const text = '[projects."/repo/feat/1-thing"]\ntrust_level = "trusted"\n';

    Vitest.expect(Codex.withCodexTrust(text, '/repo/feat/1-thing')).toBeUndefined();
  });

  Vitest.it('writes into an empty file without a leading newline', () => {
    Vitest.expect(Codex.withCodexTrust('', '/repo/x')).toBe(
      '\n[projects."/repo/x"]\ntrust_level = "trusted"\n',
    );
  });
});
