import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { CONFIG_FILE, Config, type RepoWorkspace } from '@montflow/cli';
import { Cause, Effect, Exit, Layer, Path, Schema } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import * as Workspace from '../../../modules/workspace/index.js';
import { Host } from '../../../services/index.js';
import { Engines, Records, WorkspaceEngines } from '../index.js';

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const layer = (options: Parameters<typeof Host.fake>[0]) =>
  Layer.mergeAll(WorkspaceEngines.StoreLive, Host.fake(options)).pipe(
    Layer.provideMerge(NodeServices.layer),
  );

const freshDir = Effect.fnUntraced(function* (prefix = 'mf-mode-ws-') {
  const fs = yield* FileSystem;

  return yield* fs.makeTempDirectoryScoped({ prefix });
});

const writeJson = Effect.fnUntraced(function* (
  filePath: string,
  data: Workspace.WorkspaceConfigFile,
) {
  const fs = yield* FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(path.dirname(filePath), { recursive: true });
  yield* fs.writeFileString(filePath, Workspace.encode(data));
});

const encodeConfig = Schema.encodeSync(Schema.fromJsonString(Config));

/** Write the repo config: `mode.workspace` of a config.json. */
const writeRepo = Effect.fnUntraced(function* (filePath: string, workspace: RepoWorkspace) {
  const fs = yield* FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(path.dirname(filePath), { recursive: true });
  yield* fs.writeFileString(filePath, encodeConfig({ mode: { workspace } }));
});

const failure = <A>(exit: Exit.Exit<A, string>): string =>
  Exit.isFailure(exit) ? String(Cause.squash(exit.cause)) : '';

/** Every finding's message and fix, one per line, from the verify records. */
const messagesOf = (report: WorkspaceEngines.WorkspaceVerifyReport): string =>
  Records.workspaceVerifyRows(report)
    .map((row) => `${row.message} ${row.fix}`)
    .join('\n');

Vitest.describe('workspace and issue engines', () => {
  Vitest.it.effect('halts loudly when neither global nor repo config exists', () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = yield* freshDir();
      const home = yield* freshDir('mf-mode-home-');
      const testLayer = layer({ env: { HOME: home } });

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
        Vitest.expect(msg).toContain(path.join(home, '.config/montflow/workspace.json'));
        Vitest.expect(msg).toContain(path.join(root, CONFIG_FILE));
      }

      // Aggregate `mf mode verify` allows unconfigured repos without failing CI.
      const agg = yield* WorkspaceEngines.verify(root, { allowUnconfigured: true }).pipe(
        Effect.provide(testLayer),
      );

      Vitest.expect(agg.configured).toBe(false);
      Vitest.expect(agg.errorCount).toBe(0);
      Vitest.expect(Records.workspaceVerifyRows(agg)).toEqual([
        Vitest.expect.objectContaining({ level: 'info', path: agg.paths.repoPath }),
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect(
    'merges repo config over global config and falls back to global when repo absent',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        const root = yield* freshDir();
        const home = yield* freshDir('mf-mode-home-');
        const globalPath = path.join(home, '.config/montflow/workspace.json');
        const repoPath = path.join(root, CONFIG_FILE);
        const customSpawn = path.join(root, '.agents/@montflow/custom-spawn.sh');

        yield* writeJson(globalPath, { version: 1, extends: ['herdr-app', 'github'] });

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
        yield* fs.makeDirectory(path.dirname(customSpawn), { recursive: true });
        yield* fs.writeFileString(customSpawn, '#!/usr/bin/env bash\necho ok\n');
        yield* writeRepo(repoPath, {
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
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect(
    'catches broken extends chains, cycles, unknown presets, and missing binaries/scripts',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        const root = yield* freshDir();
        const home = yield* freshDir('mf-mode-home-');
        const repoPath = path.join(root, CONFIG_FILE);

        // 1. Cycle detection: A extends B, B extends A.
        const fileA = path.join(root, '.agents/@montflow/a.json');
        const fileB = path.join(root, '.agents/@montflow/b.json');
        yield* writeJson(fileA, { version: 1, extends: './b.json' });
        yield* writeJson(fileB, { version: 1, extends: './a.json' });
        yield* writeRepo(repoPath, { extends: './a.json' });

        const cycleReport = yield* WorkspaceEngines.verify(root).pipe(
          Effect.provide(layer({ env: { HOME: home } })),
        );

        Vitest.expect(cycleReport.errorCount).toBeGreaterThan(0);
        Vitest.expect(messagesOf(cycleReport)).toContain('Cycle detected');

        // 2. Missing file target + unknown preset.
        yield* writeRepo(repoPath, { extends: ['./missing.json', 'bogus-preset'] });

        const brokenExtends = yield* WorkspaceEngines.verify(root).pipe(
          Effect.provide(layer({ env: { HOME: home } })),
        );

        Vitest.expect(brokenExtends.errorCount).toBe(2);
        const renderedBroken = messagesOf(brokenExtends);
        Vitest.expect(renderedBroken).toContain("Extended config './missing.json' not found");
        Vitest.expect(renderedBroken).toContain("Unknown preset 'bogus-preset'");

        // 3. Missing binary, missing script, and non-executable script.
        const nonExecScript = path.join(root, '.agents/@montflow/no-exec.sh');
        yield* fs.writeFileString(nonExecScript, '#!/usr/bin/env bash\n');
        yield* writeRepo(repoPath, {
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
        const renderedAvail = messagesOf(availabilityReport);
        Vitest.expect(renderedAvail).toContain('is not executable');
        Vitest.expect(renderedAvail).toContain('chmod +x');
        Vitest.expect(renderedAvail).toContain("Script './missing.sh' not found");
        Vitest.expect(renderedAvail).toContain("Required binary 'gh'");
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect(
    'rejects invalid workspace names at the CLI boundary before running any backend',
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const root = yield* freshDir();
        const home = yield* freshDir('mf-mode-home-');
        yield* writeJson(path.join(home, '.config/montflow/workspace.json'), {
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
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect(
    'auto-creates canonical in-repo worktree <repo>/<type>/<issue>-<slug> when --cwd is omitted',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        const repoRoot = yield* freshDir('mf-mode-bare-repo-');
        const mainCheckout = path.join(repoRoot, 'main');
        const bareDir = path.join(repoRoot, '.bare');
        yield* fs.makeDirectory(mainCheckout, { recursive: true });
        yield* fs.makeDirectory(bareDir, { recursive: true });
        const home = yield* freshDir('mf-mode-home-');
        yield* writeJson(path.join(home, '.config/montflow/workspace.json'), {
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

        const opened = yield* WorkspaceEngines.workspaceOpen(mainCheckout, {
          name: '000/test',
          type: 'feat',
          focus: false,
          dryRun: false,
        }).pipe(Effect.provide(testLayer));

        const expectedPath = path.join(repoRoot, 'feat', '000-test');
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
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect(
    'runs worktree.bootstrap steps wrapped in worktree.shell after creating a worktree and halts on failure',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        const repoRoot = yield* freshDir('mf-mode-boot-repo-');
        const mainCheckout = path.join(repoRoot, 'main');
        const bareDir = path.join(repoRoot, '.bare');
        yield* fs.makeDirectory(mainCheckout, { recursive: true });
        yield* fs.makeDirectory(bareDir, { recursive: true });
        const home = yield* freshDir('mf-mode-home-');
        yield* writeJson(path.join(home, '.config/montflow/workspace.json'), {
          version: 1,
          extends: 'herdr-app',
        });
        yield* writeRepo(path.join(mainCheckout, CONFIG_FILE), {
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

        const verified = yield* WorkspaceEngines.verify(mainCheckout).pipe(Effect.provide(okLayer));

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
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect(
    'runs mf worktree snatch after creating a worktree and halts the launch when it fails',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        const repoRoot = yield* freshDir('mf-mode-snatch-repo-');
        const mainCheckout = path.join(repoRoot, 'main');
        const bareDir = path.join(repoRoot, '.bare');
        yield* fs.makeDirectory(mainCheckout, { recursive: true });
        yield* fs.makeDirectory(bareDir, { recursive: true });
        const home = yield* freshDir('mf-mode-snatch-home-');
        yield* writeJson(path.join(home, '.config/montflow/workspace.json'), {
          version: 1,
          extends: 'herdr-app',
        });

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

            if (binary === 'bun' && args.join(' ') === 'run mf worktree snatch') {
              return { code: 1, stdout: '', stderr: 'no local config' };
            }

            return { code: 0, stdout: 'ok\n', stderr: '' };
          },
        });

        const failed = yield* Effect.exit(
          WorkspaceEngines.workspaceOpen(mainCheckout, {
            name: '55/snatch-fails',
            type: 'feat',
            focus: false,
            dryRun: false,
          }).pipe(Effect.provide(failLayer)),
        );

        Vitest.expect(failure(failed)).toContain('mf worktree snatch failed (exit 1)');
        Vitest.expect(failCalls).not.toContain('hc');
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.live(
    'starts local Herdr agents through Core, then waits for the desktop to adopt, name, and focus the space',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        const root = yield* freshDir();
        const home = yield* freshDir('mf-mode-home-');
        yield* writeJson(path.join(home, '.config/montflow/workspace.json'), {
          version: 1,
          extends: 'herdr-app',
        });
        const sock = path.join(home, '.config/herdr-app/herdr-app.sock');
        yield* fs.makeDirectory(path.dirname(sock), { recursive: true });
        yield* fs.writeFileString(sock, '');

        const calls: Array<{ readonly binary: string; readonly args: ReadonlyArray<string> }> = [];

        let adoptedSpace = '';
        let listings = 0;

        const testLayer = layer({
          env: { HOME: home, PATH: '/harnesses/bin', SHELL: '/bin/zsh' },
          installed: ['herdr-app', 'hc'],
          exec: (binary, args) => {
            calls.push({ binary, args });
            const label = args.find((arg) => arg.startsWith('herdr.space='));

            if (label !== undefined) adoptedSpace = label.slice('herdr.space='.length);

            const output =
              label !== undefined
                ? { address: 't23', state: 'live' }
                : args[0] === 'ls'
                  ? { spaces: listings++ === 0 ? [] : [{ id: adoptedSpace }] }
                  : { space: 'sp-local-1', pane: 'p1' };

            return {
              code: 0,
              stdout: toJson(output),
              stderr: '',
            };
          },
        });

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
        Vitest.expect(spawned.space).toMatch(/^sp[0-9a-f]{32}$/);
        Vitest.expect(spawned.id).toBe(spawned.space);
        Vitest.expect(spawned.output).toContain('t23');
        Vitest.expect(calls.slice(-5)).toEqual([
          {
            binary: 'hc',
            args: [
              'run',
              '--bg',
              '--outlive-parent',
              '--no-parent',
              '--keep',
              '--cwd',
              '/wt/feat',
              '--label',
              `herdr.space=${spawned.space}`,
              '--label',
              'workspace=my-worktree',
              '--',
              'env',
              'PATH=/harnesses/bin',
              '/bin/sh',
              '-c',
              '"$@"; exec "$0" -i',
              '/bin/zsh',
              'agy',
              '--model',
              'gemini',
              'Build feature',
            ],
          },
          { binary: 'herdr-app', args: ['ls'] },
          { binary: 'herdr-app', args: ['ls'] },
          {
            binary: 'herdr-app',
            args: ['do', 'space.rename', '--id', spawned.space, '--name', 'my-worktree'],
          },
          { binary: 'herdr-app', args: ['do', 'space.select', '--id', spawned.space] },
        ]);

        const closed = yield* WorkspaceEngines.workspaceClose(root, {
          id: 'sp-local-1',
          dryRun: false,
        }).pipe(Effect.provide(testLayer));

        Vitest.expect(closed.command).toBe(
          'herdr-app do space.close --id sp-local-1 --confirmed true',
        );
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect(
    'runs herdr-app in remote SSH topology with a fresh space id (never reuses caller main space)',
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const root = yield* freshDir();
        const home = yield* freshDir('mf-mode-home-');
        yield* writeJson(path.join(home, '.config/montflow/workspace.json'), {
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
                stdout: toJson({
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
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('runs herdr-tui open and spawn with herdr workspace create --no-focus', () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = yield* freshDir();
      const home = yield* freshDir('mf-mode-home-');
      yield* writeJson(path.join(home, '.config/montflow/workspace.json'), {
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
              stdout: toJson({ workspace_id: 'ws-9', pane_id: 'pane-3' }),
              stderr: '',
            };
          }

          return { code: 0, stdout: 'started\n', stderr: '' };
        },
      });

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
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('runs github, linear, and custom script issue providers', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const root = yield* freshDir();
      const home = yield* freshDir('mf-mode-home-');
      const repoPath = path.join(root, CONFIG_FILE);

      // GitHub preset
      yield* writeRepo(repoPath, { extends: 'github' });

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
            stdout: toJson({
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
      Vitest.expect(Records.issueRow(ghCreated)).toMatchObject({
        provider: 'github',
        id: '#99',
        'dry-run': false,
      });

      const ghViewed = yield* WorkspaceEngines.issueView(root, { id: '99', dryRun: false }).pipe(
        Effect.provide(ghLayer),
      );

      Vitest.expect(ghViewed.issue?.title).toBe('Track work');

      // Linear preset
      yield* writeRepo(repoPath, {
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
            stdout: toJson({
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
      const scriptPath = path.join(root, '.agents/@montflow/custom-issue.sh');
      yield* fs.writeFileString(scriptPath, '#!/usr/bin/env bash\n');
      yield* writeRepo(repoPath, {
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
            stdout: toJson({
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
    }).pipe(Effect.provide(NodeServices.layer)),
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
  /** The `senior-researcher` role's seat spec, when set. */
  readonly seniorResearcher?: string;
  /** Repo `mode.workspace.worktree.shell` wrapper, when set. */
  readonly shell?: readonly [string, ...ReadonlyArray<string>];
  readonly spawn?: Partial<WorkspaceEngines.WorkspaceSpawnOptions>;
}

/** Dry-run `workspace spawn` against a staged preset and roles file. */
const spawnDry = Effect.fnUntraced(function* (spec: SpawnCase) {
  const fs = yield* FileSystem;
  const path = yield* Path.Path;
  const root = yield* freshDir();
  const home = yield* freshDir('mf-mode-home-');
  yield* writeJson(path.join(home, '.config/montflow/workspace.json'), {
    version: 1,
    extends: spec.preset,
  });

  if (spec.shell !== undefined) {
    yield* writeRepo(path.join(root, CONFIG_FILE), {
      worktree: { shell: spec.shell },
    });
  }

  if (spec.local === true) {
    const sock = path.join(home, '.config/herdr-app/herdr-app.sock');
    yield* fs.makeDirectory(path.dirname(sock), { recursive: true });
    yield* fs.writeFileString(sock, '');
  }

  const testLayer = layer({
    env: { HOME: home, ...spec.env },
    installed: [
      spec.preset === 'herdr-tui' ? 'herdr' : 'hc',
      'herdr-app',
      ...(spec.installed ?? []),
    ],
  });

  return yield* Effect.gen(function* () {
    if (spec.orchestrator !== undefined) {
      yield* Engines.set(root, 'orchestrator', [spec.orchestrator]);
    }

    if (spec.seniorResearcher !== undefined) {
      yield* Engines.set(root, 'senior-researcher', [spec.seniorResearcher]);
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
  }).pipe(Effect.provide(testLayer), Effect.orDie);
});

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
      Vitest.expect(Exit.isSuccess(remote) && Records.actionRow(remote.value).harness).toBe(
        'claude-code',
      );

      const local = commandOf(
        yield* spawnDry({ preset: 'herdr-app', local: true, env: { MF_MODE_HARNESS: 'codex' } }),
      );

      Vitest.expect(local).toContain('env MF_MODE_HARNESS=codex codex "hello there"');
      Vitest.expect(local).toMatch(
        /herdr-app do space.rename --id sp[0-9a-f]{32} --name 63\/probe/,
      );
      Vitest.expect(local).not.toContain('space.select');
      Vitest.expect(local).toContain('MF_MODE_HARNESS=codex');
      Vitest.expect(local).toContain('codex');
      Vitest.expect(occurrences(local, 'hello there')).toBe(1);
      Vitest.expect(local).not.toContain('--task');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('herdr-tui runs the harness argv in the new pane', () =>
    Effect.gen(function* () {
      const command = commandOf(yield* spawnDry({ preset: 'herdr-tui', env: { CLAUDECODE: '1' } }));
      Vitest.expect(command).toContain(
        'herdr pane run "<pane-id>" env MF_MODE_HARNESS=claude-code claude "hello there"',
      );
      Vitest.expect(occurrences(command, 'hello there')).toBe(1);
    }).pipe(Effect.provide(NodeServices.layer)),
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
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('a set senior-researcher role takes precedence over the orchestrator role', () =>
    Effect.gen(function* () {
      const exit = yield* spawnDry({
        preset: 'herdr-app',
        env: { CLAUDECODE: '1' },
        installed: ['codex'],
        orchestrator: 'claude-code:opus:high',
        seniorResearcher: 'codex:gpt-5.5:high',
      });

      Vitest.expect(commandOf(exit)).toContain('env MF_MODE_HARNESS=codex codex --model gpt-5.5');
      Vitest.expect(Exit.isSuccess(exit) && exit.value.harness).toBe('codex');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('an opencode role passes its model and variant to the spawned TUI', () =>
    Effect.gen(function* () {
      const exit = yield* spawnDry({
        preset: 'herdr-app',
        env: { CLAUDECODE: '1' },
        installed: ['opencode'],
        orchestrator: 'opencode:opencode-go/deepseek-v4.1-flash:max',
      });

      Vitest.expect(commandOf(exit)).toContain(
        'env MF_MODE_HARNESS=opencode opencode mini --model "opencode-go/deepseek-v4.1-flash#max" --prompt "hello there"',
      );
      Vitest.expect(Exit.isSuccess(exit) && exit.value.harness).toBe('opencode');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('falls back to the orchestrator role when senior-researcher is unset', () =>
    Effect.gen(function* () {
      const exit = yield* spawnDry({
        preset: 'herdr-app',
        env: { CLAUDECODE: '1' },
        installed: ['codex'],
        orchestrator: 'codex:gpt-5.5:high',
      });

      Vitest.expect(commandOf(exit)).toContain('env MF_MODE_HARNESS=codex codex --model gpt-5.5');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('refuses an orchestrator role whose only harness is not installed', () =>
    Effect.gen(function* () {
      const exit = yield* spawnDry({
        preset: 'herdr-app',
        env: { CLAUDECODE: '1' },
        orchestrator: 'pi:openai/gpt-5.5',
      });

      Vitest.expect(failure(exit)).toContain('pi:openai/gpt-5.5 (pi not installed)');
      Vitest.expect(failure(exit)).toContain('mf mode roles set orchestrator');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('refuses a senior-researcher role whose only harness is not installed', () =>
    Effect.gen(function* () {
      const exit = yield* spawnDry({
        preset: 'herdr-app',
        env: { CLAUDECODE: '1' },
        seniorResearcher: 'pi:openai/gpt-5.5',
      });

      Vitest.expect(failure(exit)).toContain('pi:openai/gpt-5.5 (pi not installed)');
      Vitest.expect(failure(exit)).toContain('mf mode roles set senior-researcher');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect(
    '--cwd launches in the existing directory without creating a worktree, bootstrapping, or snatching',
    () =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const root = yield* freshDir();
        const home = yield* freshDir('mf-mode-home-');
        yield* writeJson(path.join(home, '.config/montflow/workspace.json'), {
          version: 1,
          extends: 'herdr-tui',
        });
        yield* writeRepo(path.join(root, CONFIG_FILE), {
          worktree: { bootstrap: [['bun', 'install']] },
        });
        const calls: Array<{ readonly binary: string; readonly args: ReadonlyArray<string> }> = [];

        const testLayer = layer({
          env: { HOME: home, CLAUDECODE: '1' },
          installed: ['herdr'],
          exec: (binary, args) => {
            calls.push({ binary, args });

            if (args[0] === 'workspace' && args[1] === 'create') {
              return {
                code: 0,
                stdout: toJson({ workspace_id: 'ws-9', pane_id: 'pane-3' }),
                stderr: '',
              };
            }

            return { code: 0, stdout: 'started\n', stderr: '' };
          },
        });

        const spawned = yield* WorkspaceEngines.workspaceSpawn(root, {
          cwd: '/wt/probe',
          name: '63/probe',
          args: [],
          prompt: 'hello there',
          focus: false,
          dryRun: false,
        }).pipe(Effect.provide(testLayer));

        Vitest.expect(spawned.cwd).toBe('/wt/probe');
        Vitest.expect(spawned.worktreeCreated).toBe(false);
        Vitest.expect(calls.every((call) => call.binary === 'herdr')).toBe(true);
        Vitest.expect(calls.some((call) => call.binary === 'git')).toBe(false);
        Vitest.expect(calls.some((call) => call.binary === 'bun')).toBe(false);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('asks for --harness when the harness cannot be detected', () =>
    Effect.gen(function* () {
      const exit = yield* spawnDry({ preset: 'herdr-app' });
      Vitest.expect(failure(exit)).toContain('Pass --harness');
      const flagged = yield* spawnDry({ preset: 'herdr-app', spawn: { harness: 'opencode' } });
      Vitest.expect(commandOf(flagged)).toContain(
        'env MF_MODE_HARNESS=opencode opencode --prompt "hello there"',
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('--command keeps the raw launch, and --arg needs it', () =>
    Effect.gen(function* () {
      const raw = yield* spawnDry({
        preset: 'herdr-app',
        spawn: { command: 'foo', args: ['--bar'], prompt: 'p' },
      });

      Vitest.expect(commandOf(raw)).toMatch(/--label workspace=63\/probe -- foo --bar p$/);
      Vitest.expect(Exit.isSuccess(raw) && raw.value.harness).toBeUndefined();

      const stray = yield* spawnDry({
        preset: 'herdr-app',
        env: { CLAUDECODE: '1' },
        spawn: { args: ['--bar'] },
      });

      Vitest.expect(failure(stray)).toContain('--arg applies only with --command');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect(
    'antigravity spawns pass -i, trust cwd via --settings, and wrap with worktree.shell',
    () =>
      Effect.gen(function* () {
        const remote = commandOf(
          yield* spawnDry({
            preset: 'herdr-app',
            env: { CLAUDECODE: '1' },
            installed: ['agy'],
            orchestrator: 'antigravity:gemini-4-neon-low',
            shell: ['nix', 'develop', '--command'],
          }),
        );

        Vitest.expect(remote).toContain(
          'nix develop --command env MF_MODE_HARNESS=antigravity agy --model gemini-4-neon-low --settings "{\\"trustedWorkspaces\\":[\\"/wt/probe\\"]}" -i "hello there"',
        );
        Vitest.expect(occurrences(remote, 'hello there')).toBe(1);

        const local = commandOf(
          yield* spawnDry({
            preset: 'herdr-app',
            local: true,
            env: { CLAUDECODE: '1' },
            installed: ['agy'],
            orchestrator: 'antigravity:gemini-4-neon-low',
            shell: ['nix', 'develop', '--command'],
          }),
        );

        Vitest.expect(local).toContain(
          'nix develop --command env MF_MODE_HARNESS=antigravity agy --model gemini-4-neon-low --settings "{\\"trustedWorkspaces\\":[\\"/wt/probe\\"]}" -i "hello there"',
        );
        Vitest.expect(local).not.toContain('--task');

        const tui = commandOf(
          yield* spawnDry({
            preset: 'herdr-tui',
            env: { CLAUDECODE: '1' },
            installed: ['agy'],
            orchestrator: 'antigravity:gemini-4-neon-low',
            shell: ['nix', 'develop', '--command'],
          }),
        );

        Vitest.expect(tui).toContain(
          'herdr pane run "<pane-id>" nix develop --command env MF_MODE_HARNESS=antigravity agy --model gemini-4-neon-low --settings "{\\"trustedWorkspaces\\":[\\"/wt/probe\\"]}" -i "hello there"',
        );
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('custom script spawn receives worktree.shell-wrapped command and args', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const root = yield* freshDir();
      const home = yield* freshDir('mf-mode-home-');
      const scriptPath = path.join(root, '.agents/@montflow/custom-spawn.sh');
      yield* fs.makeDirectory(path.dirname(scriptPath), { recursive: true });
      yield* fs.writeFileString(scriptPath, '#!/usr/bin/env bash\n');
      yield* writeRepo(path.join(root, CONFIG_FILE), {
        workspace: {
          name: 'custom-ws',
          spawn: { script: './custom-spawn.sh' },
        },
        worktree: { shell: ['nix', 'develop', '--command'] },
      });

      let seenEnv: Readonly<Record<string, string | undefined>> = {};
      let seenArgs: ReadonlyArray<string> = [];

      const testLayer = layer({
        env: { HOME: home },
        installed: ['agy'],
        executables: [scriptPath],
        exec: (_bin, args, opts) => {
          seenEnv = opts.env ?? {};
          seenArgs = args;

          return { code: 0, stdout: toJson({ id: 'ws-1' }), stderr: '' };
        },
      });

      yield* WorkspaceEngines.workspaceSpawn(root, {
        cwd: '/wt/probe',
        name: '63/probe',
        args: [],
        harness: 'antigravity',
        prompt: 'hello there',
        focus: false,
        dryRun: false,
      }).pipe(Effect.provide(testLayer));

      Vitest.expect(seenEnv['MF_MODE_COMMAND']).toBe('nix');
      Vitest.expect(seenEnv['MF_MODE_HARNESS']).toBe('antigravity');
      Vitest.expect(seenArgs).toEqual([
        'nix',
        'develop',
        '--command',
        'env',
        'MF_MODE_HARNESS=antigravity',
        'agy',
        '--settings',
        '{"trustedWorkspaces":["/wt/probe"]}',
        '-i',
        'hello there',
      ]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
