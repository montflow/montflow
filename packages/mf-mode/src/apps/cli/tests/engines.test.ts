import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { CONFIG_FILE, readConfig } from '@montflow/cli';
import { Cause, Effect, Exit, Layer, Path, Schema } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import type * as Dispatch from '../../../modules/dispatch/index.js';
import { Host } from '../../../services/index.js';
import { Engines, Records } from '../index.js';

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const freshRoot = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem;

  return yield* fs.makeTempDirectoryScoped({ prefix: 'mf-mode-cli-' });
});

const layer = (options: Parameters<typeof Host.fake>[0]) =>
  Layer.mergeAll(Engines.StoreLive, Host.fake(options)).pipe(
    Layer.provideMerge(NodeServices.layer),
  );

/** The refusal text of a failed engine call. */
const failure = <A>(exit: Exit.Exit<A, string>): string =>
  Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : '';

Vitest.describe('roles engines', () => {
  Vitest.it.effect('show lists every role as default until one is set', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot();
      const before = yield* Engines.show(root);
      Vitest.expect(Records.roleRows(before)).toContainEqual({ role: 'bug-fix', seats: 'default' });

      yield* Engines.set(root, 'bug-fix', ['claude-code:opus:xhigh,codex:gpt-5.5:high']);
      const after = yield* Engines.show(root);
      Vitest.expect(Records.roleRows(after)).toContainEqual({
        role: 'bug-fix',
        seats: 'claude-code:opus:xhigh,codex:gpt-5.5:high',
      });
      Vitest.expect((yield* readConfig(root)).mode?.roles?.['bug-fix']).toHaveLength(1);

      yield* Engines.unset(root, 'bug-fix');
      Vitest.expect(Records.roleRows(yield* Engines.show(root))).toContainEqual({
        role: 'bug-fix',
        seats: 'default',
      });
    }).pipe(Effect.provide(layer({}))),
  );

  Vitest.it.effect('set refuses a combination its harness rejects and writes nothing', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const root = yield* freshRoot();
      const exit = yield* Effect.exit(Engines.set(root, 'feature', ['codex:fable']));
      Vitest.expect(failure(exit)).toContain('codex runs OpenAI models only');
      Vitest.expect(yield* fs.exists(path.join(root, CONFIG_FILE))).toBe(false);
      Vitest.expect(
        failure(yield* Effect.exit(Engines.set(root, 'nope', ['codex:gpt-5.5']))),
      ).toContain("Unknown role 'nope'");
      Vitest.expect(
        failure(
          yield* Effect.exit(Engines.set(root, 'feature', ['codex:gpt-5.5', 'codex:gpt-5.4'])),
        ),
      ).toContain('not a panel');
    }).pipe(Effect.provide(layer({}))),
  );

  Vitest.it.effect('verify reports hand-edited roles, and nothing resolves from them', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const root = yield* freshRoot();
      const empty = yield* Engines.verify(root);
      Vitest.expect(Records.rolesVerifyRows(empty)).toEqual([
        {
          level: 'info',
          path: empty.path,
          message: 'No mode.roles in the config: every role uses its defaults.',
          fix: '',
        },
      ]);

      yield* fs.makeDirectory(path.join(root, '.agents/@montflow'), { recursive: true });
      yield* fs.writeFileString(
        path.join(root, CONFIG_FILE),
        toJson({ mode: { roles: { feature: [[{ harness: 'codex', model: 'fable' }]] } } }),
      );
      const report = yield* Engines.verify(root);
      Vitest.expect(report.errorCount).toBe(1);
      Vitest.expect(Records.rolesVerifyRows(report)).toContainEqual(
        Vitest.expect.objectContaining({ level: 'error', path: 'mode.roles.feature[1][1].model' }),
      );
      Vitest.expect(
        failure(yield* Effect.exit(Engines.resolve(root, 'feature', 'claude-code'))),
      ).toContain('mf mode roles verify');
    }).pipe(Effect.provide(layer({}))),
  );

  Vitest.it.effect('resolve gives one actionable record per seat', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot();
      yield* Engines.set(root, 'interrogate-reviewers', [
        'claude-code:fable:high',
        'pi:openai/gpt-5.5,codex:gpt-5.5:high',
        'pi:google/gemini-4-neon',
      ]);
      const resolution = yield* Engines.resolve(root, 'interrogate-reviewers', undefined);
      const head = { role: 'interrogate-reviewers', source: 'set', current: 'claude-code' };
      Vitest.expect(Records.resolveRows(resolution)).toEqual([
        {
          ...head,
          seat: 1,
          run: 'native',
          harness: 'claude-code',
          model: 'fable',
          effort: 'high',
          skipped: '',
          next: 'spawn with your subagent tool on this model and effort',
        },
        {
          ...head,
          seat: 2,
          run: 'dispatch',
          harness: 'codex',
          model: 'gpt-5.5',
          effort: 'high',
          skipped: 'pi:openai/gpt-5.5 (pi not installed)',
          next: 'mf mode dispatch interrogate-reviewers --seat 2 --brief <file>',
        },
        {
          ...head,
          seat: 3,
          run: 'dropped',
          harness: '',
          model: '',
          effort: '',
          skipped: 'pi:google/gemini-4-neon (pi not installed)',
          next: 'skip this seat and say so',
        },
      ]);
      const [unset] = Records.resolveRows(yield* Engines.resolve(root, 'feature', undefined));
      Vitest.expect(unset).toMatchObject({ source: 'default', model: 'default' });

      const [orchestrator] = Records.resolveRows(
        yield* Engines.resolve(root, 'orchestrator', undefined),
      );

      Vitest.expect(orchestrator?.next).toBe('mf mode workspace spawn launches it');

      const [unsetSenior] = Records.resolveRows(
        yield* Engines.resolve(root, 'senior-researcher', undefined),
      );

      Vitest.expect(unsetSenior?.next).toContain('senior-researcher');
      Vitest.expect(unsetSenior?.next).toContain('orchestrator');

      yield* Engines.set(root, 'senior-researcher', ['codex:gpt-5.5:high']);

      const [setSenior] = Records.resolveRows(
        yield* Engines.resolve(root, 'senior-researcher', undefined),
      );

      Vitest.expect(setSenior?.next).toBe('mf mode workspace spawn launches it');

      const [junior] = Records.resolveRows(
        yield* Engines.resolve(root, 'junior-researcher', undefined),
      );

      Vitest.expect(junior?.next).toContain('subagent');
    }).pipe(Effect.provide(layer({ env: { CLAUDECODE: '1' }, installed: ['codex'] }))),
  );

  Vitest.it.effect('resolve refuses to guess the harness', () =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(Engines.resolve(yield* freshRoot(), 'feature', undefined));
      Vitest.expect(failure(exit)).toContain('Pass --harness');
      const bad = yield* Effect.exit(Engines.resolve(yield* freshRoot(), 'feature', 'cursor'));
      Vitest.expect(failure(bad)).toContain("'cursor' is not a harness");
    }).pipe(Effect.provide(layer({}))),
  );
});

const setup = (root: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path.Path;
    yield* Engines.set(root, 'arena-runners', ['claude-code:opus', 'codex:gpt-5.5:high']);
    yield* fs.writeFileString(path.join(root, 'brief.md'), 'Fix the bug.\n');
    const profile = path.join(root, '.agents/@montflow/profiles/mf-mode-generic-worker');
    yield* fs.makeDirectory(profile, { recursive: true });
    yield* fs.writeFileString(
      path.join(profile, 'PROFILE.md'),
      '---\nname: w\n---\n# Worker\n\nRead mf-mode.\n',
    );
  });

const options = (brief: string, seat: number): Engines.DispatchOptions => ({
  role: 'arena-runners',
  seat,
  brief,
  profile: Engines.DEFAULT_PROFILE,
  access: 'write',
  harness: undefined,
  dryRun: false,
});

Vitest.describe('dispatch engine', () => {
  const runs: Array<Dispatch.Plan> = [];

  Vitest.it.effect('runs a dispatch seat as the profile, in the workspace', () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = yield* freshRoot();
      const brief = path.join(root, 'brief.md');
      yield* setup(root);
      const result = yield* Engines.dispatch(root, options(brief, 2));
      Vitest.expect(result.exitCode).toBe(3);
      Vitest.expect(runs).toHaveLength(1);
      const [plan] = runs;
      Vitest.expect(plan?.binary).toBe('codex');
      Vitest.expect(plan?.stdin).toBe(
        '# Worker\n\nRead mf-mode.\n\n---\n\n# Task\n\nFix the bug.\n',
      );
      Vitest.expect(result.command).toContain('codex exec --model gpt-5.5');

      const dry = yield* Engines.dispatch(root, { ...options(brief, 2), dryRun: true });
      Vitest.expect(dry.exitCode).toBeUndefined();
      Vitest.expect(runs).toHaveLength(1);
    }).pipe(
      Effect.provide(layer({ env: { CLAUDECODE: '1' }, installed: ['codex'], exitCode: 3, runs })),
    ),
  );

  Vitest.it.effect('refuses a native seat, a missing seat, and a missing profile', () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = yield* freshRoot();
      const brief = path.join(root, 'brief.md');
      yield* setup(root);
      Vitest.expect(
        failure(yield* Effect.exit(Engines.dispatch(root, options(brief, 1)))),
      ).toContain('runs natively on claude-code');
      Vitest.expect(
        failure(yield* Effect.exit(Engines.dispatch(root, options(brief, 9)))),
      ).toContain('has 2 seats, not 9');
      Vitest.expect(
        failure(
          yield* Effect.exit(Engines.dispatch(root, { ...options(brief, 2), profile: 'ghost' })),
        ),
      ).toContain('mf profiles doctor');
    }).pipe(Effect.provide(layer({ env: { CLAUDECODE: '1' }, installed: ['codex'] }))),
  );
});
