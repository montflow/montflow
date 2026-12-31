import * as Vitest from '@effect/vitest';
import * as Dispatch from '../index.js';

Vitest.describe('plan', () => {
  Vitest.it('claude-code: print mode, prompt on stdin', () => {
    const plan = Dispatch.plan(
      { harness: 'claude-code', model: 'opus', effort: 'xhigh' },
      'P',
      'write',
    );

    Vitest.expect([plan.binary, ...plan.args]).toEqual([
      'claude',
      '-p',
      '--model',
      'opus',
      '--effort',
      'xhigh',
      '--permission-mode',
      'auto',
    ]);
    Vitest.expect(plan.stdin).toBe('P');
    Vitest.expect(plan.env).toEqual({ MF_MODE_HARNESS: 'claude-code' });
    Vitest.expect(
      Dispatch.plan({ harness: 'claude-code', model: 'opus' }, 'P', 'read-only').args.at(-1),
    ).toBe('plan');
  });

  Vitest.it('codex: exec with a sandbox, prompt on stdin', () => {
    const plan = Dispatch.plan(
      { harness: 'codex', model: 'gpt-5.5', effort: 'high' },
      'P',
      'read-only',
    );

    Vitest.expect([plan.binary, ...plan.args]).toEqual([
      'codex',
      'exec',
      '--model',
      'gpt-5.5',
      '--config',
      'model_reasoning_effort="high"',
      '--sandbox',
      'read-only',
      '-',
    ]);
    Vitest.expect(plan.stdin).toBe('P');
  });

  Vitest.it('opencode: the effort is the model variant, prompt as the message', () => {
    const plan = Dispatch.plan(
      { harness: 'opencode', model: 'openai/gpt-5.5', effort: 'high' },
      'P',
      'write',
    );

    Vitest.expect([plan.binary, ...plan.args]).toEqual([
      'opencode',
      'run',
      '--model',
      'openai/gpt-5.5#high',
      '--auto',
      'P',
    ]);
    Vitest.expect(plan.stdin).toBeUndefined();
    Vitest.expect(
      Dispatch.plan({ harness: 'opencode', model: 'openai/gpt-5.5' }, 'P', 'read-only').args,
    ).toContain('plan');
  });

  Vitest.it('pi: print mode with thinking, read-only tools when asked', () => {
    const plan = Dispatch.plan(
      { harness: 'pi', model: 'openai/gpt-5.5', effort: 'high' },
      'P',
      'read-only',
    );

    Vitest.expect([plan.binary, ...plan.args]).toEqual([
      'pi',
      '-p',
      '--model',
      'openai/gpt-5.5',
      '--thinking',
      'high',
      '--tools',
      'read,grep,find,ls',
      'P',
    ]);
  });

  Vitest.it('antigravity: print mode with model, effort, and auto/plan mode', () => {
    const plan = Dispatch.plan(
      { harness: 'antigravity', model: 'gemini-4-neon', effort: 'high' },
      'P',
      'write',
    );

    Vitest.expect([plan.binary, ...plan.args]).toEqual([
      'agy',
      '-p',
      'P',
      '--model',
      'gemini-4-neon',
      '--effort',
      'high',
      '--mode',
      'auto',
    ]);
    Vitest.expect(plan.stdin).toBeUndefined();
    Vitest.expect(plan.env).toEqual({ MF_MODE_HARNESS: 'antigravity' });
    Vitest.expect(
      Dispatch.plan({ harness: 'antigravity', model: 'gemini-4-neon' }, 'P', 'read-only').args,
    ).toEqual(['-p', 'P', '--model', 'gemini-4-neon', '--mode', 'plan']);
  });
});

const env = (harness: string) => ['env', `MF_MODE_HARNESS=${harness}`];

Vitest.describe('launch', () => {
  Vitest.it('claude-code: model, effort, positional prompt', () => {
    Vitest.expect(
      Dispatch.launch({ harness: 'claude-code', model: 'opus', effort: 'xhigh' }, 'P'),
    ).toEqual([...env('claude-code'), 'claude', '--model', 'opus', '--effort', 'xhigh', 'P']);
    Vitest.expect(Dispatch.launch({ harness: 'claude-code' }, 'P')).toEqual([
      ...env('claude-code'),
      'claude',
      'P',
    ]);
  });

  Vitest.it('codex: effort as a config override, positional prompt', () => {
    Vitest.expect(
      Dispatch.launch({ harness: 'codex', model: 'gpt-5.5', effort: 'high' }, 'P'),
    ).toEqual([
      ...env('codex'),
      'codex',
      '--model',
      'gpt-5.5',
      '--config',
      'model_reasoning_effort="high"',
      'P',
    ]);
    Vitest.expect(Dispatch.launch({ harness: 'codex' }, 'P')).toEqual([
      ...env('codex'),
      'codex',
      'P',
    ]);
  });

  Vitest.it('opencode: a role model runs mini with --model model#variant', () => {
    Vitest.expect(
      Dispatch.launch({ harness: 'opencode', model: 'openai/gpt-5.5', effort: 'high' }, 'P'),
    ).toEqual([
      ...env('opencode'),
      'opencode',
      'mini',
      '--model',
      'openai/gpt-5.5#high',
      '--prompt',
      'P',
    ]);
    Vitest.expect(Dispatch.launch({ harness: 'opencode', model: 'openai/gpt-5.5' }, 'P')).toEqual([
      ...env('opencode'),
      'opencode',
      'mini',
      '--model',
      'openai/gpt-5.5',
      '--prompt',
      'P',
    ]);
    Vitest.expect(Dispatch.launch({ harness: 'opencode' }, 'P')).toEqual([
      ...env('opencode'),
      'opencode',
      '--prompt',
      'P',
    ]);
  });

  Vitest.it('pi: effort as thinking, positional prompt', () => {
    Vitest.expect(
      Dispatch.launch({ harness: 'pi', model: 'openai/gpt-5.5', effort: 'high' }, 'P'),
    ).toEqual([...env('pi'), 'pi', '--model', 'openai/gpt-5.5', '--thinking', 'high', 'P']);
    Vitest.expect(Dispatch.launch({ harness: 'pi' }, 'P')).toEqual([...env('pi'), 'pi', 'P']);
  });

  Vitest.it('antigravity: model, effort, -i prompt, and trustedWorkspaces when cwd is set', () => {
    Vitest.expect(
      Dispatch.launch({ harness: 'antigravity', model: 'gemini-4-neon', effort: 'high' }, 'P'),
    ).toEqual([
      ...env('antigravity'),
      'agy',
      '--model',
      'gemini-4-neon',
      '--effort',
      'high',
      '-i',
      'P',
    ]);
    Vitest.expect(Dispatch.launch({ harness: 'antigravity' }, 'P')).toEqual([
      ...env('antigravity'),
      'agy',
      '-i',
      'P',
    ]);
    Vitest.expect(
      Dispatch.launch({ harness: 'antigravity', model: 'gemini-4-neon' }, 'P', {
        cwd: '/wt/feat',
      }),
    ).toEqual([
      ...env('antigravity'),
      'agy',
      '--model',
      'gemini-4-neon',
      '--settings',
      '{"trustedWorkspaces":["/wt/feat"]}',
      '-i',
      'P',
    ]);
  });

  Vitest.it('omits an undefined or empty prompt', () => {
    Vitest.expect(Dispatch.launch({ harness: 'claude-code' }, undefined)).toEqual([
      ...env('claude-code'),
      'claude',
    ]);
    Vitest.expect(Dispatch.launch({ harness: 'opencode' }, '')).toEqual([
      ...env('opencode'),
      'opencode',
    ]);
    Vitest.expect(Dispatch.launch({ harness: 'antigravity' }, '')).toEqual([
      ...env('antigravity'),
      'agy',
    ]);
  });
});

Vitest.describe('describe and prompt', () => {
  Vitest.it('replaces the prompt with a placeholder and quotes odd args', () => {
    const text = 'a long brief';

    const codex = Dispatch.plan(
      { harness: 'codex', model: 'gpt-5.5', effort: 'low' },
      text,
      'write',
    );

    Vitest.expect(Dispatch.describe(codex, text)).toBe(
      `codex exec --model gpt-5.5 --config 'model_reasoning_effort="low"' --sandbox workspace-write - < <brief>`,
    );
    const opencode = Dispatch.plan({ harness: 'opencode', model: 'openai/gpt-5.5' }, text, 'write');
    Vitest.expect(Dispatch.describe(opencode, text)).toBe(
      'opencode run --model openai/gpt-5.5 --auto <brief>',
    );

    const antigravity = Dispatch.plan(
      { harness: 'antigravity', model: 'gemini-4-neon', effort: 'high' },
      text,
      'write',
    );

    Vitest.expect(Dispatch.describe(antigravity, text)).toBe(
      'agy -p <brief> --model gemini-4-neon --effort high --mode auto',
    );
  });

  Vitest.it('strips frontmatter and puts the profile before the task', () => {
    Vitest.expect(Dispatch.body('---\nname: x\n---\n# X\n\nBody\n')).toBe('# X\n\nBody');
    Vitest.expect(Dispatch.prompt('# X', ' do it \n')).toBe('# X\n\n---\n\n# Task\n\ndo it\n');
    Vitest.expect(Dispatch.prompt(undefined, ' do it \n')).toBe('do it');
  });
});
