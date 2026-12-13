import * as Vitest from '@effect/vitest';
import * as Roles from '../index.js';

const paths = (roles: Roles.Roles): ReadonlyArray<string> =>
  Roles.check(roles)
    .filter((issue) => issue.severity === 'error')
    .map((issue) => issue.path);

Vitest.describe('check', () => {
  Vitest.it('accepts valid roles', () => {
    Vitest.expect(
      Roles.check({
        'bug-fix': [
          [
            { harness: 'claude-code', model: 'opus', effort: 'xhigh' },
            { harness: 'codex', model: 'gpt-5.5', effort: 'high' },
          ],
        ],
        'interrogate-reviewers': [
          [{ harness: 'claude-code', model: 'fable' }],
          [{ harness: 'opencode', model: 'google/gemini-4-neon', effort: 'max' }],
          [{ harness: 'pi', model: 'anthropic/claude-sonnet-5', effort: 'high' }],
        ],
      }),
    ).toEqual([]);
  });

  Vitest.it('rejects a model its harness does not run', () => {
    Vitest.expect(paths({ feature: [[{ harness: 'codex', model: 'fable' }]] })).toEqual([
      'mode.roles.feature[1][1].model',
    ]);
    Vitest.expect(paths({ feature: [[{ harness: 'claude-code', model: 'gpt-5.5' }]] })).toEqual([
      'mode.roles.feature[1][1].model',
    ]);
    Vitest.expect(paths({ feature: [[{ harness: 'opencode', model: 'gpt-5.5' }]] })).toEqual([
      'mode.roles.feature[1][1].model',
    ]);
    Vitest.expect(
      paths({ feature: [[{ harness: 'claude-code', model: 'claude-opus-5-5[1m]' }]] }),
    ).toEqual([]);
    Vitest.expect(
      paths({ feature: [[{ harness: 'antigravity', model: 'gemini-4-neon' }]] }),
    ).toEqual([]);
    Vitest.expect(
      paths({ feature: [[{ harness: 'antigravity', model: 'claude-opus-5-5-high' }]] }),
    ).toEqual([]);
    Vitest.expect(paths({ feature: [[{ harness: 'antigravity', model: 'gpt-5.5' }]] })).toEqual([
      'mode.roles.feature[1][1].model',
    ]);
    Vitest.expect(
      paths({ feature: [[{ harness: 'antigravity', model: 'google/gemini-4-neon' }]] }),
    ).toEqual(['mode.roles.feature[1][1].model']);
    Vitest.expect(paths({ feature: [[{ harness: 'antigravity', model: 'opus' }]] })).toEqual([
      'mode.roles.feature[1][1].model',
    ]);
  });

  Vitest.it('rejects an effort its harness does not take', () => {
    Vitest.expect(
      paths({ feature: [[{ harness: 'codex', model: 'gpt-5.5', effort: 'max' }]] }),
    ).toEqual(['mode.roles.feature[1][1].effort']);
    Vitest.expect(
      paths({ feature: [[{ harness: 'claude-code', model: 'opus', effort: 'minimal' }]] }),
    ).toEqual(['mode.roles.feature[1][1].effort']);
    Vitest.expect(
      paths({
        feature: [[{ harness: 'antigravity', model: 'gemini-4-neon', effort: 'minimal' }]],
      }),
    ).toEqual(['mode.roles.feature[1][1].effort']);
    Vitest.expect(
      paths({
        feature: [[{ harness: 'antigravity', model: 'gemini-4-neon', effort: 'xhigh' }]],
      }),
    ).toEqual([]);
  });

  Vitest.it('rejects unknown roles, empty seats, and several seats outside a panel', () => {
    Vitest.expect(paths({ nope: [[{ harness: 'codex', model: 'gpt-5.5' }]] })).toEqual([
      'mode.roles.nope',
    ]);
    Vitest.expect(paths({ feature: [] })).toEqual(['mode.roles.feature']);
    Vitest.expect(paths({ feature: [[]] })).toEqual(['mode.roles.feature[1]']);
    const seat: Roles.Seat = [{ harness: 'codex', model: 'gpt-5.5' }];
    Vitest.expect(paths({ feature: [seat, seat] })).toEqual(['mode.roles.feature']);
    Vitest.expect(paths({ 'arena-runners': [seat, seat] })).toEqual([]);
  });

  Vitest.it('warns on a harness repeated within one seat', () => {
    const issues = Roles.check({
      feature: [
        [
          { harness: 'codex', model: 'gpt-5.5' },
          { harness: 'codex', model: 'gpt-5.4' },
        ],
      ],
    });

    Vitest.expect(issues.map((issue) => issue.severity)).toEqual(['warning']);
  });
});

Vitest.describe('specs', () => {
  Vitest.it('splits the effort only when the last segment is an effort word', () => {
    Vitest.expect(Roles.parseCandidate('claude-code:opus:xhigh')).toEqual({
      ok: true,
      value: { harness: 'claude-code', model: 'opus', effort: 'xhigh' },
    });
    Vitest.expect(Roles.parseCandidate('antigravity:gemini-4-neon:high')).toEqual({
      ok: true,
      value: { harness: 'antigravity', model: 'gemini-4-neon', effort: 'high' },
    });
    Vitest.expect(Roles.parseCandidate('opencode:ollama/qwen:7b')).toEqual({
      ok: true,
      value: { harness: 'opencode', model: 'ollama/qwen:7b' },
    });
    Vitest.expect(Roles.parseCandidate('cursor:x').ok).toBe(false);
    Vitest.expect(Roles.parseCandidate('codex:').ok).toBe(false);
  });

  Vitest.it('round-trips a seat', () => {
    const spec = 'claude-code:opus:xhigh,codex:gpt-5.5:high,opencode:openai/gpt-5.5';
    const seat = Roles.parseSeat(spec);
    Vitest.expect(seat.ok && Roles.formatSeat(seat.value)).toBe(spec);
  });

  Vitest.it('sets and unsets a role', () => {
    const seat = [{ harness: 'codex' as const, model: 'gpt-5.5' }];
    const roles = Roles.setRole({}, 'feature', [seat]);
    Vitest.expect(roles['feature']).toEqual([seat]);
    Vitest.expect(Roles.unsetRole(roles, 'feature')).toEqual({});
  });
});

Vitest.describe('resolve', () => {
  const file = Roles.setRole({}, 'interrogate-reviewers', [
    [{ harness: 'claude-code', model: 'fable', effort: 'high' }],
    [
      { harness: 'pi', model: 'openai/gpt-5.5' },
      { harness: 'codex', model: 'gpt-5.5' },
    ],
    [{ harness: 'pi', model: 'google/gemini-4-neon' }],
  ]);

  Vitest.it('runs the current harness natively, dispatches installed ones, drops the rest', () => {
    const resolution = Roles.resolve(
      file,
      'interrogate-reviewers',
      'claude-code',
      (harness) => harness === 'codex',
    );

    Vitest.expect(resolution.source).toBe('set');
    Vitest.expect(resolution.seats.map((seat) => seat.run)).toEqual([
      'native',
      'dispatch',
      'dropped',
    ]);
    Vitest.expect(resolution.seats[1]?.candidate?.harness).toBe('codex');
    Vitest.expect(resolution.seats[1]?.skipped.map((entry) => entry.reason)).toEqual([
      'pi not installed',
    ]);
  });

  Vitest.it('prefers the first available candidate even over the current harness', () => {
    const resolution = Roles.resolve(file, 'interrogate-reviewers', 'codex', () => true);
    Vitest.expect(resolution.seats.map((seat) => `${seat.run}:${seat.candidate?.harness}`)).toEqual(
      ['dispatch:claude-code', 'dispatch:pi', 'dispatch:pi'],
    );
  });

  Vitest.it('an unset role is one native default seat', () => {
    const resolution = Roles.resolve(file, 'feature', 'opencode', () => false);
    Vitest.expect(resolution).toEqual({
      role: 'feature',
      source: 'default',
      current: 'opencode',
      seats: [{ seat: 1, run: 'native', skipped: [] }],
    });
  });

  Vitest.it('resolves antigravity natively inside Antigravity and via dispatch elsewhere', () => {
    const agyFile = Roles.setRole({}, 'feature', [
      [{ harness: 'antigravity', model: 'gemini-4-neon', effort: 'high' }],
    ]);

    Vitest.expect(Roles.resolve(agyFile, 'feature', 'antigravity', () => false).seats[0]?.run).toBe(
      'native',
    );
    Vitest.expect(
      Roles.resolve(agyFile, 'feature', 'claude-code', (h) => h === 'antigravity').seats[0]?.run,
    ).toBe('dispatch');
  });
});

Vitest.describe('detectHarness', () => {
  Vitest.it('reads the harness markers', () => {
    Vitest.expect(Roles.detectHarness({ CLAUDECODE: '1' })).toEqual({
      ok: true,
      value: 'claude-code',
    });
    Vitest.expect(Roles.detectHarness({ CODEX_THREAD_ID: 'x' })).toEqual({
      ok: true,
      value: 'codex',
    });
    Vitest.expect(Roles.detectHarness({ OPENCODE: '1' })).toEqual({ ok: true, value: 'opencode' });
    Vitest.expect(Roles.detectHarness({ ANTIGRAVITY_AGENT: '1' })).toEqual({
      ok: true,
      value: 'antigravity',
    });
    Vitest.expect(Roles.detectHarness({ ANTIGRAVITY_CONVERSATION_ID: 'conv-1' })).toEqual({
      ok: true,
      value: 'antigravity',
    });
    Vitest.expect(Roles.detectHarness({ MF_MODE_HARNESS: 'antigravity' })).toEqual({
      ok: true,
      value: 'antigravity',
    });
  });

  Vitest.it('lets MF_MODE_HARNESS settle a nested session', () => {
    Vitest.expect(Roles.detectHarness({ CLAUDECODE: '1', CODEX_THREAD_ID: 'x' }).ok).toBe(false);
    Vitest.expect(
      Roles.detectHarness({ CLAUDECODE: '1', CODEX_THREAD_ID: 'x', MF_MODE_HARNESS: 'codex' }),
    ).toEqual({ ok: true, value: 'codex' });
    Vitest.expect(Roles.detectHarness({ MF_MODE_HARNESS: 'cursor' }).ok).toBe(false);
  });

  Vitest.it('refuses to guess with no markers', () => {
    Vitest.expect(Roles.detectHarness({})).toEqual({
      ok: false,
      reason: 'Cannot tell which harness this is.',
    });
  });
});
