import * as Fs from 'node:fs';
import * as Os from 'node:os';
import * as NodePath from 'node:path';
import * as Vitest from '@effect/vitest';
import { Cause, Effect, Exit, Layer } from 'effect';
import { NodeFileSystem, NodePath as EffectNodePath } from '@effect/platform-node';
import * as Workspace from '../../../modules/workspace/index.js';
import { Host } from '../../../services/index.js';
import { Engines, WorkspaceEngines, WorkspaceRenderers } from '../index.js';

const PlatformLive = Layer.mergeAll(NodeFileSystem.layer, EffectNodePath.layer);

const layer = (options: Parameters<typeof Host.fake>[0]) =>
  Layer.mergeAll(WorkspaceEngines.StoreLive, PlatformLive, Host.fake(options));

const freshDir = (prefix = 'mf-mode-ws-'): string =>
  Fs.mkdtempSync(NodePath.join(Os.tmpdir(), prefix));

const writeJson = (filePath: string, data: Workspace.WorkspaceConfigFile): void => {
  Fs.mkdirSync(NodePath.dirname(filePath), { recursive: true });
  Fs.writeFileSync(filePath, Workspace.encode(data));
};

const failure = <A>(exit: Exit.Exit<A, string>): string =>
  Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : '';

Vitest.describe('workspace and issue engines', () => {
  Vitest.it.effect('halts loudly when neither global nor repo config exists', () =>
    Effect.gen(function* () {
      const root = freshDir();
      const home = freshDir('mf-mode-home-');
      const testLayer = layer({ env: { HOME: home } });
      try {
        const wsExit = yield* Effect.exit(
          WorkspaceEngines.resolveWorkspace(root).pipe(Effect.provide(testLayer)),
        );
        const issueExit = yield* Effect.exit(
          WorkspaceEngines.resolveIssue(root).pipe(Effect.provide(testLayer)),
        );
        const verifyExit = yield* Effect.exit(
          WorkspaceEngines.verify(root).pipe(Effect.provide(testLayer)),
        );

        for (const msg of [failure(wsExit), failure(issueExit), failure(verifyExit)]) {
          Vitest.expect(msg).toContain('HALT:');
          Vitest.expect(msg).toContain('herdr-app, herdr-tui');
          Vitest.expect(msg).toContain('github, linear');
          Vitest.expect(msg).toContain(NodePath.join(home, '.config/montflow/workspace.json'));
          Vitest.expect(msg).toContain(
            NodePath.join(root, '.agents/@montflow/mode/workspace.json'),
          );
        }

        // Aggregate `mf-mode verify` allows unconfigured repos without failing CI.
        const agg = yield* WorkspaceEngines.verify(root, { allowUnconfigured: true }).pipe(
          Effect.provide(testLayer),
        );
        Vitest.expect(agg.configured).toBe(false);
        Vitest.expect(agg.errorCount).toBe(0);
        Vitest.expect(WorkspaceRenderers.verify(agg)).toContain('no-file');
      } finally {
        Fs.rmSync(root, { recursive: true, force: true });
        Fs.rmSync(home, { recursive: true, force: true });
      }
    }),
  );

  Vitest.it.effect(
    'merges repo config over global config and falls back to global when repo absent',
    () =>
      Effect.gen(function* () {
        const root = freshDir();
        const home = freshDir('mf-mode-home-');
        const globalPath = NodePath.join(home, '.config/montflow/workspace.json');
        const repoPath = NodePath.join(root, '.agents/@montflow/mode/workspace.json');
        const customSpawn = NodePath.join(root, '.agents/@montflow/mode/custom-spawn.sh');
        try {
          writeJson(globalPath, { version: 1, extends: ['herdr-app', 'github'] });

          const globalLayer = layer({
            env: { HOME: home },
            installed: ['hc', 'gh', 'linear'],
            executables: [customSpawn],
          });

          // Global only: repo absent -> uses global.
          const wsGlobal = yield* WorkspaceEngines.resolveWorkspace(root).pipe(
            Effect.provide(globalLayer),
          );
          const issueGlobal = yield* WorkspaceEngines.resolveIssue(root).pipe(
            Effect.provide(globalLayer),
          );
          Vitest.expect(wsGlobal.scope).toBe('global');
          Vitest.expect(wsGlobal.domain.name).toBe('herdr-app');
          Vitest.expect(issueGlobal.domain.name).toBe('github');

          // Add repo override: switches issue to linear and overrides only workspace.spawn.
          Fs.mkdirSync(NodePath.dirname(customSpawn), { recursive: true });
          Fs.writeFileSync(customSpawn, '#!/usr/bin/env bash\necho ok\n');
          writeJson(repoPath, {
            version: 1,
            extends: 'linear',
            workspace: {
              spawn: { script: './custom-spawn.sh', args: ['--fast'] },
            },
          });

          const wsMerged = yield* WorkspaceEngines.resolveWorkspace(root).pipe(
            Effect.provide(globalLayer),
          );
          const issueMerged = yield* WorkspaceEngines.resolveIssue(root).pipe(
            Effect.provide(globalLayer),
          );
          Vitest.expect(wsMerged.scope).toBe('merged');
          Vitest.expect(wsMerged.domain.name).toBe('herdr-app');
          Vitest.expect(wsMerged.domain.open?.kind).toBe('builtin');
          Vitest.expect(wsMerged.domain.spawn?.kind).toBe('script');
          Vitest.expect(wsMerged.domain.close?.kind).toBe('builtin');
          Vitest.expect(issueMerged.scope).toBe('merged');
          Vitest.expect(issueMerged.domain.name).toBe('linear');

          const report = yield* WorkspaceEngines.verify(root).pipe(Effect.provide(globalLayer));
          Vitest.expect(report.errorCount).toBe(0);
        } finally {
          Fs.rmSync(root, { recursive: true, force: true });
          Fs.rmSync(home, { recursive: true, force: true });
        }
      }),
  );

  Vitest.it.effect(
    'catches broken extends chains, cycles, unknown presets, and missing binaries/scripts',
    () =>
      Effect.gen(function* () {
        const root = freshDir();
        const home = freshDir('mf-mode-home-');
        const repoPath = NodePath.join(root, '.agents/@montflow/mode/workspace.json');
        try {
          // 1. Cycle detection: A extends B, B extends A.
          const fileA = NodePath.join(root, '.agents/@montflow/mode/a.json');
          const fileB = NodePath.join(root, '.agents/@montflow/mode/b.json');
          writeJson(fileA, { version: 1, extends: './b.json' });
          writeJson(fileB, { version: 1, extends: './a.json' });
          writeJson(repoPath, { version: 1, extends: './a.json' });

          const cycleReport = yield* WorkspaceEngines.verify(root).pipe(
            Effect.provide(layer({ env: { HOME: home } })),
          );
          Vitest.expect(cycleReport.errorCount).toBeGreaterThan(0);
          Vitest.expect(WorkspaceRenderers.verify(cycleReport)).toContain('Cycle detected');

          // 2. Missing file target + unknown preset.
          writeJson(repoPath, { version: 1, extends: ['./missing.json', 'bogus-preset'] });
          const brokenExtends = yield* WorkspaceEngines.verify(root).pipe(
            Effect.provide(layer({ env: { HOME: home } })),
          );
          Vitest.expect(brokenExtends.errorCount).toBe(2);
          const renderedBroken = WorkspaceRenderers.verify(brokenExtends);
          Vitest.expect(renderedBroken).toContain("Extended config './missing.json' not found");
          Vitest.expect(renderedBroken).toContain("Unknown preset 'bogus-preset'");

          // 3. Missing binary, missing script, and non-executable script.
          const nonExecScript = NodePath.join(root, '.agents/@montflow/mode/no-exec.sh');
          Fs.writeFileSync(nonExecScript, '#!/usr/bin/env bash\n');
          writeJson(repoPath, {
            version: 1,
            extends: 'github',
            workspace: {
              name: 'custom-ws',
              label: 'Custom WS',
              open: { script: './no-exec.sh' },
              spawn: { script: './missing.sh' },
            },
          });
          const availabilityReport = yield* WorkspaceEngines.verify(root).pipe(
            Effect.provide(layer({ env: { HOME: home }, installed: [], executables: [] })),
          );
          Vitest.expect(availabilityReport.errorCount).toBe(4);
          const renderedAvail = WorkspaceRenderers.verify(availabilityReport);
          Vitest.expect(renderedAvail).toContain('is not executable');
          Vitest.expect(renderedAvail).toContain('chmod +x');
          Vitest.expect(renderedAvail).toContain("Script './missing.sh' not found");
          Vitest.expect(renderedAvail).toContain("Required binary 'gh'");
        } finally {
          Fs.rmSync(root, { recursive: true, force: true });
          Fs.rmSync(home, { recursive: true, force: true });
        }
      }),
  );

  Vitest.it.effect(
    'rejects invalid workspace names at the CLI boundary before running any backend',
    () =>
      Effect.gen(function* () {
        const root = freshDir();
        const home = freshDir('mf-mode-home-');
        writeJson(NodePath.join(home, '.config/montflow/workspace.json'), {
          version: 1,
          extends: 'herdr-app',
        });
        let execCalls = 0;
        const testLayer = layer({
          env: { HOME: home },
          installed: ['hc'],
          exec: () => {
            execCalls += 1;
            return { code: 0, stdout: '', stderr: '' };
          },
        });
        try {
          const badOpen = yield* Effect.exit(
            WorkspaceEngines.workspaceOpen(root, {
              cwd: '/wt/feat',
              name: 'feat/not-allowed',
              focus: false,
              dryRun: false,
            }).pipe(Effect.provide(testLayer)),
          );
          Vitest.expect(failure(badOpen)).toContain("Invalid workspace name 'feat/not-allowed'");
          Vitest.expect(execCalls).toBe(0);
        } finally {
          Fs.rmSync(root, { recursive: true, force: true });
          Fs.rmSync(home, { recursive: true, force: true });
        }
      }),
  );

  Vitest.it.effect(
    'auto-creates canonical in-repo worktree <repo>/<type>/<issue>-<slug> when --cwd is omitted',
    () =>
      Effect.gen(function* () {
        const repoRoot = freshDir('mf-mode-bare-repo-');
        const mainCheckout = NodePath.join(repoRoot, 'main');
        const bareDir = NodePath.join(repoRoot, '.bare');
        Fs.mkdirSync(mainCheckout, { recursive: true });
        Fs.mkdirSync(bareDir, { recursive: true });
        const home = freshDir('mf-mode-home-');
        writeJson(NodePath.join(home, '.config/montflow/workspace.json'), {
          version: 1,
          extends: 'herdr-app',
        });

        const calls: Array<{ readonly binary: string; readonly args: ReadonlyArray<string> }> = [];
        const testLayer = layer({
          env: { HOME: home },
          installed: ['hc'],
          exec: (binary, args) => {
            calls.push({ binary, args });
            if (binary === 'git' && args[0] === 'rev-parse' && args[1] === '--git-common-dir') {
              return { code: 0, stdout: `${bareDir}\n`, stderr: '' };
            }
            if (binary === 'git' && args[0] === 'show-ref') {
              return { code: 1, stdout: '', stderr: '' };
            }
            return { code: 0, stdout: 'ok\n', stderr: '' };
          },
        });
        try {
          const opened = yield* WorkspaceEngines.workspaceOpen(mainCheckout, {
            name: '000/test',
            type: 'feat',
            focus: false,
            dryRun: false,
          }).pipe(Effect.provide(testLayer));

          const expectedPath = NodePath.join(repoRoot, 'feat', '000-test');
          Vitest.expect(opened.cwd).toBe(expectedPath);
          Vitest.expect(opened.branch).toBe('feat/000-test');
          Vitest.expect(opened.worktreeCreated).toBe(true);
          Vitest.expect(
            calls.some(
              (c) =>
                c.binary === 'git' &&
                c.args[0] === 'worktree' &&
                c.args[1] === 'add' &&
                c.args[2] === expectedPath &&
                c.args[3] === '-b' &&
                c.args[4] === 'feat/000-test' &&
                c.args[5] === 'origin/main',
            ),
          ).toBe(true);
          Vitest.expect(opened.command).toContain(`--cwd ${expectedPath}`);
        } finally {
          Fs.rmSync(repoRoot, { recursive: true, force: true });
          Fs.rmSync(home, { recursive: true, force: true });
        }
      }),
  );

  Vitest.it.effect(
    'runs worktree.bootstrap steps wrapped in worktree.shell after creating a worktree and halts on failure',
    () =>
      Effect.gen(function* () {
        const repoRoot = freshDir('mf-mode-boot-repo-');
        const mainCheckout = NodePath.join(repoRoot, 'main');
        const bareDir = NodePath.join(repoRoot, '.bare');
        Fs.mkdirSync(mainCheckout, { recursive: true });
        Fs.mkdirSync(bareDir, { recursive: true });
        const home = freshDir('mf-mode-home-');
        writeJson(NodePath.join(home, '.config/montflow/workspace.json'), {
          version: 1,
          extends: 'herdr-app',
        });
        writeJson(NodePath.join(mainCheckout, '.agents/@montflow/mode/workspace.json'), {
          version: 1,
          worktree: {
            shell: ['nix', 'develop', '--command'],
            bootstrap: [['bun', 'install'], { name: 'doctor', cmd: ['bun', 'run', 'mf-doctor'] }],
          },
        });

        const calls: Array<{ readonly binary: string; readonly args: ReadonlyArray<string> }> = [];
        const okLayer = layer({
          env: { HOME: home },
          installed: ['hc', 'nix'],
          exec: (binary, args) => {
            calls.push({ binary, args });
            if (binary === 'git' && args[0] === 'rev-parse') {
              return { code: 0, stdout: `${bareDir}\n`, stderr: '' };
            }
            if (binary === 'git' && args[0] === 'show-ref') {
              return { code: 1, stdout: '', stderr: '' };
            }
            return { code: 0, stdout: 'ok\n', stderr: '' };
          },
        });
        try {
          const verified = yield* WorkspaceEngines.verify(mainCheckout).pipe(
            Effect.provide(okLayer),
          );
          Vitest.expect(verified.errorCount).toBe(0);

          const opened = yield* WorkspaceEngines.workspaceOpen(mainCheckout, {
            name: '52/boot-test',
            type: 'feat',
            focus: false,
            dryRun: false,
          }).pipe(Effect.provide(okLayer));
          Vitest.expect(opened.worktreeCreated).toBe(true);

          const nixCalls = calls.filter((c) => c.binary === 'nix');
          Vitest.expect(nixCalls).toEqual([
            { binary: 'nix', args: ['develop', '--command', 'bun', 'install'] },
            { binary: 'nix', args: ['develop', '--command', 'bun', 'run', 'mf-doctor'] },
          ]);

          const standalone = yield* WorkspaceEngines.workspaceBootstrap(mainCheckout, {
            dryRun: true,
          }).pipe(Effect.provide(okLayer));
          Vitest.expect(standalone.steps).toHaveLength(2);
          Vitest.expect(standalone.steps[0]?.command).toBe('nix develop --command bun install');

          // Failing bootstrap step must halt before invoking `hc run`.
          const failCalls: Array<string> = [];
          const failLayer = layer({
            env: { HOME: home },
            installed: ['hc', 'nix'],
            exec: (binary, args) => {
              failCalls.push(binary);
              if (binary === 'git' && args[0] === 'rev-parse') {
                return { code: 0, stdout: `${bareDir}\n`, stderr: '' };
              }
              if (binary === 'git' && args[0] === 'show-ref') {
                return { code: 1, stdout: '', stderr: '' };
              }
              if (binary === 'nix') {
                return { code: 1, stdout: '', stderr: 'lockfile broken' };
              }
              return { code: 0, stdout: 'ok\n', stderr: '' };
            },
          });
          const failed = yield* Effect.exit(
            WorkspaceEngines.workspaceOpen(mainCheckout, {
              name: '52/broken-boot',
              type: 'feat',
              focus: false,
              dryRun: false,
            }).pipe(Effect.provide(failLayer)),
          );
          Vitest.expect(failure(failed)).toContain("Worktree bootstrap step 'bun install' failed");
          Vitest.expect(failCalls).not.toContain('hc');
        } finally {
          Fs.rmSync(repoRoot, { recursive: true, force: true });
          Fs.rmSync(home, { recursive: true, force: true });
        }
      }),
  );

  Vitest.it.effect(
    'runs herdr-app in local topology using herdr-app do space.new when herdr-app.sock exists',
    () =>
      Effect.gen(function* () {
        const root = freshDir();
        const home = freshDir('mf-mode-home-');
        writeJson(NodePath.join(home, '.config/montflow/workspace.json'), {
          version: 1,
          extends: 'herdr-app',
        });
        const sock = NodePath.join(home, '.config/herdr-app/herdr-app.sock');
        Fs.mkdirSync(NodePath.dirname(sock), { recursive: true });
        Fs.writeFileSync(sock, '');

        const calls: Array<{ readonly binary: string; readonly args: ReadonlyArray<string> }> = [];
        const testLayer = layer({
          env: { HOME: home },
          installed: ['herdr-app', 'hc'],
          exec: (binary, args) => {
            calls.push({ binary, args });
            return {
              code: 0,
              stdout: JSON.stringify({ space: 'sp-local-1', pane: 'p1' }),
              stderr: '',
            };
          },
        });
        try {
          const opened = yield* WorkspaceEngines.workspaceOpen(root, {
            cwd: '/wt/feat',
            name: '52/workspace-providers',
            focus: false,
            dryRun: false,
          }).pipe(Effect.provide(testLayer));
          Vitest.expect(opened.topology).toBe('local');
          Vitest.expect(opened.space).toBe('sp-local-1');
          Vitest.expect(opened.command).toBe(
            'herdr-app do space.new --name 52/workspace-providers --folder /wt/feat --focus false',
          );

          const spawned = yield* WorkspaceEngines.workspaceSpawn(root, {
            cwd: '/wt/feat',
            name: 'my-worktree',
            command: 'agy',
            args: ['--model', 'gemini'],
            prompt: 'Build feature',
            focus: true,
            dryRun: false,
          }).pipe(Effect.provide(testLayer));
          Vitest.expect(spawned.topology).toBe('local');
          Vitest.expect(spawned.command).toContain('herdr-app do space.new --name my-worktree');
          Vitest.expect(spawned.command).toContain('--task "Build feature"');

          const closed = yield* WorkspaceEngines.workspaceClose(root, {
            id: 'sp-local-1',
            dryRun: false,
          }).pipe(Effect.provide(testLayer));
          Vitest.expect(closed.command).toBe(
            'herdr-app do space.close --id sp-local-1 --confirmed true',
          );
        } finally {
          Fs.rmSync(root, { recursive: true, force: true });
          Fs.rmSync(home, { recursive: true, force: true });
        }
      }),
  );

  Vitest.it.effect(
    'runs herdr-app in remote SSH topology with a fresh space id (never reuses caller main space)',
    () =>
      Effect.gen(function* () {
        const root = freshDir();
        const home = freshDir('mf-mode-home-');
        writeJson(NodePath.join(home, '.config/montflow/workspace.json'), {
          version: 1,
          extends: 'herdr-app',
        });
        const calls: Array<{ readonly binary: string; readonly args: ReadonlyArray<string> }> = [];
        const testLayer = layer({
          env: { HOME: home, HC_TERMINAL_ID: 't14' },
          installed: ['hc'],
          exec: (binary, args) => {
            calls.push({ binary, args });
            if (binary === 'hc' && args[0] === 'ls') {
              return {
                code: 0,
                stdout: JSON.stringify({
                  terminals: [
                    { address: 't14', cwd: '/wt/feat', state: 'live' },
                    { address: 't20', cwd: '/wt/feat', state: 'live' },
                  ],
                }),
                stderr: '',
              };
            }
            return { code: 0, stdout: 't21\n', stderr: '' };
          },
        });
        try {
          const opened = yield* WorkspaceEngines.workspaceOpen(root, {
            cwd: '/wt/feat',
            name: '52/demo-feature',
            focus: false,
            dryRun: false,
          }).pipe(Effect.provide(testLayer));
          Vitest.expect(opened.topology).toBe('remote');
          Vitest.expect(opened.space).toMatch(/^sp[0-9a-f]{32}$/);
          // Must NEVER call `hc get` to inherit caller's main space.
          Vitest.expect(calls.some((c) => c.binary === 'hc' && c.args[0] === 'get')).toBe(false);
          Vitest.expect(opened.command).toContain(
            `hc run --bg --outlive-parent --no-parent --keep --cwd /wt/feat --label herdr.space=${opened.space} --label workspace=52/demo-feature`,
          );

          const spawned = yield* WorkspaceEngines.workspaceSpawn(root, {
            cwd: '/wt/feat',
            name: 'demo-feature',
            command: 'agy',
            args: ['--model', 'gemini'],
            prompt: 'Build feature',
            focus: false,
            dryRun: false,
          }).pipe(Effect.provide(testLayer));
          Vitest.expect(spawned.topology).toBe('remote');
          Vitest.expect(spawned.space).toMatch(/^sp[0-9a-f]{32}$/);
          Vitest.expect(spawned.space).not.toBe(opened.space);
          Vitest.expect(spawned.command).toContain('agy --model gemini "Build feature"');

          const closed = yield* WorkspaceEngines.workspaceClose(root, {
            cwd: '/wt/feat',
            dryRun: false,
          }).pipe(Effect.provide(testLayer));
          Vitest.expect(closed.id).toBe('t20');
          Vitest.expect(
            calls.some((c) => c.binary === 'hc' && c.args[0] === 'kill' && c.args[1] === 't20'),
          ).toBe(true);
        } finally {
          Fs.rmSync(root, { recursive: true, force: true });
          Fs.rmSync(home, { recursive: true, force: true });
        }
      }),
  );

  Vitest.it.effect('runs herdr-tui open and spawn with herdr workspace create --no-focus', () =>
    Effect.gen(function* () {
      const root = freshDir();
      const home = freshDir('mf-mode-home-');
      writeJson(NodePath.join(home, '.config/montflow/workspace.json'), {
        version: 1,
        extends: 'herdr-tui',
      });
      const calls: Array<{ readonly binary: string; readonly args: ReadonlyArray<string> }> = [];
      const testLayer = layer({
        env: { HOME: home },
        installed: ['herdr'],
        exec: (binary, args) => {
          calls.push({ binary, args });
          if (args[0] === 'workspace' && args[1] === 'create') {
            return {
              code: 0,
              stdout: JSON.stringify({ workspace_id: 'ws-9', pane_id: 'pane-3' }),
              stderr: '',
            };
          }
          return { code: 0, stdout: 'started\n', stderr: '' };
        },
      });
      try {
        const opened = yield* WorkspaceEngines.workspaceOpen(root, {
          cwd: '/wt/demo',
          name: '52/demo',
          focus: false,
          dryRun: false,
        }).pipe(Effect.provide(testLayer));
        Vitest.expect(opened.command).toBe(
          'herdr workspace create --cwd /wt/demo --label 52/demo --no-focus',
        );
        Vitest.expect(opened.id).toBe('ws-9');

        const spawned = yield* WorkspaceEngines.workspaceSpawn(root, {
          cwd: '/wt/demo',
          name: '52/demo',
          command: 'claude',
          args: [],
          focus: false,
          dryRun: false,
        }).pipe(Effect.provide(testLayer));
        Vitest.expect(spawned.command).toContain('herdr pane run pane-3 claude');
      } finally {
        Fs.rmSync(root, { recursive: true, force: true });
        Fs.rmSync(home, { recursive: true, force: true });
      }
    }),
  );

  Vitest.it.effect('runs github, linear, and custom script issue providers', () =>
    Effect.gen(function* () {
      const root = freshDir();
      const home = freshDir('mf-mode-home-');
      const repoPath = NodePath.join(root, '.agents/@montflow/mode/workspace.json');
      try {
        // GitHub preset
        writeJson(repoPath, { version: 1, extends: 'github' });
        const ghLayer = layer({
          env: { HOME: home },
          installed: ['gh'],
          exec: (_bin, args) => {
            if (args[1] === 'create') {
              return {
                code: 0,
                stdout: 'https://github.com/montflow/montflow/issues/99\n',
                stderr: '',
              };
            }
            return {
              code: 0,
              stdout: JSON.stringify({
                number: 99,
                title: 'Track work',
                state: 'OPEN',
                url: 'https://github.com/montflow/montflow/issues/99',
                body: 'Details',
                labels: [{ name: 'feat' }],
                assignees: [],
              }),
              stderr: '',
            };
          },
        });
        const ghCreated = yield* WorkspaceEngines.issueCreate(root, {
          title: 'Track work',
          body: 'Details',
          labels: ['feat'],
          assignees: [],
          dryRun: false,
        }).pipe(Effect.provide(ghLayer));
        Vitest.expect(ghCreated.issue?.id).toBe('#99');
        Vitest.expect(WorkspaceRenderers.issueResult(ghCreated)).toContain('provider=github');

        const ghViewed = yield* WorkspaceEngines.issueView(root, { id: '99', dryRun: false }).pipe(
          Effect.provide(ghLayer),
        );
        Vitest.expect(ghViewed.issue?.title).toBe('Track work');

        // Linear preset
        writeJson(repoPath, {
          version: 1,
          extends: 'linear',
          issue: { env: { LINEAR_TEAM: 'CORE' } },
        });
        const linearLayer = layer({
          env: { HOME: home },
          installed: ['linear'],
          exec: (_bin, args) => {
            if (args[1] === 'create') {
              return {
                code: 0,
                stdout: 'Created issue CORE-12 https://linear.app/mf/issue/CORE-12\n',
                stderr: '',
              };
            }
            return {
              code: 0,
              stdout: JSON.stringify({
                identifier: 'CORE-12',
                title: 'Linear item',
                state: { name: 'Todo' },
                url: 'https://linear.app/mf/issue/CORE-12',
              }),
              stderr: '',
            };
          },
        });
        const linCreated = yield* WorkspaceEngines.issueCreate(root, {
          title: 'Linear item',
          labels: [],
          assignees: [],
          dryRun: false,
        }).pipe(Effect.provide(linearLayer));
        Vitest.expect(linCreated.issue?.id).toBe('CORE-12');
        Vitest.expect(linCreated.command).toContain('--team CORE');

        const linViewed = yield* WorkspaceEngines.issueView(root, {
          id: 'CORE-12',
          dryRun: false,
        }).pipe(Effect.provide(linearLayer));
        Vitest.expect(linViewed.issue?.state).toBe('Todo');

        // Custom script provider with custom name + label
        const scriptPath = NodePath.join(root, '.agents/@montflow/mode/custom-issue.sh');
        Fs.writeFileSync(scriptPath, '#!/usr/bin/env bash\n');
        writeJson(repoPath, {
          version: 1,
          issue: {
            name: 'jira-team',
            label: 'Team Jira',
            create: { script: './custom-issue.sh', args: ['create'] },
            view: { script: './custom-issue.sh', args: ['view'] },
          },
        });
        let seenEnv: Readonly<Record<string, string | undefined>> = {};
        const customLayer = layer({
          env: { HOME: home },
          executables: [scriptPath],
          exec: (_bin, _args, opts) => {
            seenEnv = opts.env ?? {};
            return {
              code: 0,
              stdout: JSON.stringify({
                id: 'JIRA-7',
                title: 'Custom tracked',
                state: 'OPEN',
                url: 'https://jira.local/JIRA-7',
              }),
              stderr: '',
            };
          },
        });
        const customCreated = yield* WorkspaceEngines.issueCreate(root, {
          title: 'Custom tracked',
          body: 'Body text',
          labels: ['p1'],
          assignees: ['alex'],
          dryRun: false,
        }).pipe(Effect.provide(customLayer));
        Vitest.expect(customCreated.provider).toBe('jira-team');
        Vitest.expect(customCreated.providerLabel).toBe('Team Jira');
        Vitest.expect(customCreated.issue?.id).toBe('JIRA-7');
        Vitest.expect(seenEnv['MF_MODE_SLOT']).toBe('issue.create');
        Vitest.expect(seenEnv['MF_MODE_PROVIDER']).toBe('jira-team');
        Vitest.expect(seenEnv['MF_MODE_PROVIDER_LABEL']).toBe('Team Jira');
        Vitest.expect(seenEnv['MF_MODE_ISSUE_TITLE']).toBe('Custom tracked');
      } finally {
        Fs.rmSync(root, { recursive: true, force: true });
        Fs.rmSync(home, { recursive: true, force: true });
      }
    }),
  );
});

interface SpawnCase {
  readonly preset: 'herdr-app' | 'herdr-tui';
  /** herdr-app only: stage `herdr-app.sock` so the local topology is used. */
  readonly local?: boolean;
  readonly env?: Readonly<Record<string, string>>;
  readonly installed?: ReadonlyArray<string>;
  /** The `orchestrator` role's seat spec, when set. */
  readonly orchestrator?: string;
  readonly spawn?: Partial<WorkspaceEngines.WorkspaceSpawnOptions>;
}

/** Dry-run `workspace spawn` against a staged preset and roles file. */
const spawnDry = (
  spec: SpawnCase,
): Effect.Effect<Exit.Exit<Workspace.WorkspaceActionResult, string>> => {
  const root = freshDir();
  const home = freshDir('mf-mode-home-');
  writeJson(NodePath.join(home, '.config/montflow/workspace.json'), {
    version: 1,
    extends: spec.preset,
  });
  if (spec.local === true) {
    const sock = NodePath.join(home, '.config/herdr-app/herdr-app.sock');
    Fs.mkdirSync(NodePath.dirname(sock), { recursive: true });
    Fs.writeFileSync(sock, '');
  }
  const testLayer = layer({
    env: { HOME: home, ...spec.env },
    installed: [
      spec.preset === 'herdr-tui' ? 'herdr' : 'hc',
      'herdr-app',
      ...(spec.installed ?? []),
    ],
  });
  return Effect.gen(function* () {
    if (spec.orchestrator !== undefined) {
      yield* Engines.set(root, 'orchestrator', [spec.orchestrator]);
    }
    return yield* Effect.exit(
      WorkspaceEngines.workspaceSpawn(root, {
        cwd: '/wt/probe',
        name: '63/probe',
        args: [],
        prompt: 'hello there',
        focus: false,
        dryRun: true,
        ...spec.spawn,
      }),
    );
  }).pipe(
    Effect.provide(testLayer),
    Effect.orDie,
    Effect.ensuring(
      Effect.sync(() => {
        Fs.rmSync(root, { recursive: true, force: true });
        Fs.rmSync(home, { recursive: true, force: true });
      }),
    ),
  );
};

const commandOf = (exit: Exit.Exit<Workspace.WorkspaceActionResult, string>): string =>
  Exit.isSuccess(exit) ? exit.value.command : `failed: ${failure(exit)}`;

const occurrences = (text: string, needle: string): number => text.split(needle).length - 1;

Vitest.describe('workspace spawn launches the orchestrator harness', () => {
  Vitest.it.effect('herdr-app launches the detected harness with the prompt inside argv', () =>
    Effect.gen(function* () {
      const remote = yield* spawnDry({ preset: 'herdr-app', env: { CLAUDECODE: '1' } });
      const command = commandOf(remote);
      Vitest.expect(command).toContain('env MF_MODE_HARNESS=claude-code claude "hello there"');
      Vitest.expect(occurrences(command, 'hello there')).toBe(1);
      Vitest.expect(Exit.isSuccess(remote) && remote.value.harness).toBe('claude-code');
      Vitest.expect(
        Exit.isSuccess(remote) && WorkspaceRenderers.workspaceAction(remote.value),
      ).toContain('harness=claude-code');

      const local = commandOf(
        yield* spawnDry({ preset: 'herdr-app', local: true, env: { MF_MODE_HARNESS: 'codex' } }),
      );
      Vitest.expect(local).toContain('herdr-app do space.new --name 63/probe');
      Vitest.expect(local).toContain('MF_MODE_HARNESS=codex');
      Vitest.expect(local).toContain('codex');
      Vitest.expect(occurrences(local, 'hello there')).toBe(1);
      Vitest.expect(local).not.toContain('--task');
    }),
  );

  Vitest.it.effect('herdr-tui runs the harness argv in the new pane', () =>
    Effect.gen(function* () {
      const command = commandOf(yield* spawnDry({ preset: 'herdr-tui', env: { CLAUDECODE: '1' } }));
      Vitest.expect(command).toContain(
        'herdr pane run "<pane-id>" env MF_MODE_HARNESS=claude-code claude "hello there"',
      );
      Vitest.expect(occurrences(command, 'hello there')).toBe(1);
    }),
  );

  Vitest.it.effect('a set orchestrator role picks the harness, model and effort', () =>
    Effect.gen(function* () {
      const exit = yield* spawnDry({
        preset: 'herdr-app',
        env: { CLAUDECODE: '1' },
        installed: ['codex'],
        orchestrator: 'codex:gpt-5.5:high',
      });
      Vitest.expect(commandOf(exit)).toContain(
        'env MF_MODE_HARNESS=codex codex --model gpt-5.5 --config "model_reasoning_effort=\\"high\\"" "hello there"',
      );
      Vitest.expect(Exit.isSuccess(exit) && exit.value.harness).toBe('codex');
    }),
  );

  Vitest.it.effect('refuses an orchestrator role whose only harness is not installed', () =>
    Effect.gen(function* () {
      const exit = yield* spawnDry({
        preset: 'herdr-app',
        env: { CLAUDECODE: '1' },
        orchestrator: 'pi:openai/gpt-5.5',
      });
      Vitest.expect(failure(exit)).toContain('pi:openai/gpt-5.5 (pi not installed)');
      Vitest.expect(failure(exit)).toContain('mf-mode roles set orchestrator');
    }),
  );

  Vitest.it.effect('asks for --harness when the harness cannot be detected', () =>
    Effect.gen(function* () {
      const exit = yield* spawnDry({ preset: 'herdr-app' });
      Vitest.expect(failure(exit)).toContain('Pass --harness');
      const flagged = yield* spawnDry({ preset: 'herdr-app', spawn: { harness: 'opencode' } });
      Vitest.expect(commandOf(flagged)).toContain(
        'env MF_MODE_HARNESS=opencode opencode --prompt "hello there"',
      );
    }),
  );

  Vitest.it.effect('--command keeps the raw launch, and --arg needs it', () =>
    Effect.gen(function* () {
      const raw = yield* spawnDry({
        preset: 'herdr-app',
        spawn: { command: 'foo', args: ['--bar'], prompt: 'p' },
      });
      Vitest.expect(commandOf(raw)).toMatch(/--label workspace=63\/probe foo --bar p$/);
      Vitest.expect(Exit.isSuccess(raw) && raw.value.harness).toBeUndefined();
      const stray = yield* spawnDry({
        preset: 'herdr-app',
        env: { CLAUDECODE: '1' },
        spawn: { args: ['--bar'] },
      });
      Vitest.expect(failure(stray)).toContain('--arg applies only with --command');
    }),
  );
});
