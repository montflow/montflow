import * as Vitest from '@effect/vitest';
import * as Workspace from '../index.js';
import { Schema } from 'effect';

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

Vitest.describe('workspace module', () => {
  Vitest.it('decodes valid config with extends, presets, and custom scripts', () => {
    const raw = toJson({
      version: 1,
      extends: ['herdr-app', 'github'],
      workspace: {
        name: 'my-herdr',
        label: 'My Herdr App',
        spawn: { script: './scripts/spawn.sh', args: ['--fast'], env: { FOO: 'bar' } },
      },
      issue: {
        env: { GH_REPO: 'montflow/montflow' },
      },
    });

    const decoded = Workspace.decode(raw, 'workspace.json');
    Vitest.expect(decoded.issues).toEqual([]);
    Vitest.expect(decoded.file?.version).toBe(1);
    Vitest.expect(Workspace.normalizeExtends(decoded.file?.extends)).toEqual([
      'herdr-app',
      'github',
    ]);
  });

  Vitest.it('rejects excess fields, bad version, and unknown domain presets', () => {
    const excess = Workspace.decode(toJson({ version: 1, unknownField: true }), 'repo');
    Vitest.expect(excess.file).toBeUndefined();
    Vitest.expect(excess.issues.length).toBeGreaterThan(0);

    const badVersion = Workspace.decode(toJson({ version: 2 }), 'repo');
    Vitest.expect(badVersion.file).toBeUndefined();
    Vitest.expect(badVersion.issues[0]?.path).toContain('version');

    const badPresets = Workspace.decode(
      toJson({
        version: 1,
        workspace: { preset: 'tmux' },
        issue: { preset: 'jira' },
      }),
      'repo',
    );

    Vitest.expect(badPresets.file).toBeUndefined();
    Vitest.expect(badPresets.issues.map((i) => i.path)).toEqual([
      'repo:workspace.preset',
      'repo:issue.preset',
    ]);
    Vitest.expect(badPresets.issues[0]?.fix).toContain('herdr-app, herdr-tui');
    Vitest.expect(badPresets.issues[1]?.fix).toContain('github, linear');
  });

  Vitest.it('classifies extends entries into presets, file paths, and unknown presets', () => {
    Vitest.expect(Workspace.classifyExtends('herdr-app')).toEqual({
      kind: 'preset',
      preset: 'herdr-app',
    });
    Vitest.expect(Workspace.classifyExtends('linear')).toEqual({
      kind: 'preset',
      preset: 'linear',
    });
    Vitest.expect(Workspace.classifyExtends('./base.json')).toEqual({
      kind: 'file',
      spec: './base.json',
    });
    Vitest.expect(Workspace.classifyExtends('~/shared/workspace.json')).toEqual({
      kind: 'file',
      spec: '~/shared/workspace.json',
    });
    Vitest.expect(Workspace.classifyExtends('/etc/montflow/base.json')).toEqual({
      kind: 'file',
      spec: '/etc/montflow/base.json',
    });
    Vitest.expect(Workspace.classifyExtends('custom.json')).toEqual({
      kind: 'file',
      spec: 'custom.json',
    });
    Vitest.expect(Workspace.classifyExtends('zellij')).toEqual({
      kind: 'unknown-preset',
      name: 'zellij',
    });
  });

  Vitest.it(
    'merges repo overrides on top of global presets and preserves unset domains/slots',
    () => {
      const globalBase = Workspace.mergeConfig(
        Workspace.expandPreset('herdr-app', 'global'),
        Workspace.expandPreset('github', 'global'),
      );

      const repoOverride = Workspace.mergeConfig(
        Workspace.expandPreset('linear', 'repo'),
        Workspace.resolveOwnConfig(
          {
            workspace: {
              spawn: { script: './spawn.sh', env: { CUSTOM: '1' } },
              env: { WS_TAG: 'montflow' },
            },
            issue: { env: { LINEAR_TEAM: 'ENG' } },
          },
          'repo',
          (script) => `/repo/${script.replace(/^\.\//, '')}`,
        ),
      );

      const merged = Workspace.mergeConfig(globalBase, repoOverride);

      Vitest.expect(merged.workspace?.name).toBe('herdr-app');
      Vitest.expect(merged.workspace?.open?.kind).toBe('builtin');
      Vitest.expect(merged.workspace?.open?.env).toEqual({ WS_TAG: 'montflow' });
      Vitest.expect(merged.workspace?.spawn?.kind).toBe('script');

      if (merged.workspace?.spawn?.kind === 'script') {
        Vitest.expect(merged.workspace.spawn.resolvedPath).toBe('/repo/spawn.sh');
        Vitest.expect(merged.workspace.spawn.env).toEqual({ WS_TAG: 'montflow', CUSTOM: '1' });
      }

      Vitest.expect(merged.workspace?.close?.kind).toBe('builtin');

      Vitest.expect(merged.issue?.name).toBe('linear');
      Vitest.expect(merged.issue?.create?.kind).toBe('builtin');
      Vitest.expect(merged.issue?.create?.env).toEqual({ LINEAR_TEAM: 'ENG' });
    },
  );

  Vitest.it('builds fail-loudly halt messages naming both config paths and all presets', () => {
    const message = Workspace.haltMessage('all', {
      globalPath: '/home/dev/.config/montflow/workspace.json',
      repoPath: '/repo/.agents/@montflow/config.json',
    });

    Vitest.expect(message).toContain('HALT:');
    Vitest.expect(message).toContain('/home/dev/.config/montflow/workspace.json');
    Vitest.expect(message).toContain('/repo/.agents/@montflow/config.json');
    Vitest.expect(message).toContain('herdr-app, herdr-tui');
    Vitest.expect(message).toContain('github, linear');
    Vitest.expect(message).toContain('mf-mode-workspace-configuration-setup');
    Vitest.expect(message).toContain('mf-mode-workspace-provider');
    Vitest.expect(message).toContain('git-tracked');
  });

  Vitest.it('decodes and builds wrapped worktree.shell + worktree.bootstrap plans', () => {
    const raw = toJson({
      version: 1,
      worktree: {
        shell: ['nix', 'develop', '--command'],
        bootstrap: [['bun', 'install'], { name: 'sync payload', cmd: ['bun', 'run', 'mf-doctor'] }],
      },
    });

    const decoded = Workspace.decode(raw, 'repo');
    Vitest.expect(decoded.issues).toEqual([]);
    Vitest.expect(decoded.file?.worktree?.shell).toEqual(['nix', 'develop', '--command']);

    if (decoded.file === undefined) return;
    const resolved = Workspace.resolveOwnConfig(decoded.file, 'repo', () => undefined);
    Vitest.expect(resolved.worktree?.bootstrap).toEqual([
      { name: 'bun install', cmd: ['bun', 'install'] },
      { name: 'sync payload', cmd: ['bun', 'run', 'mf-doctor'] },
    ]);

    const step0 = resolved.worktree?.bootstrap[0];
    Vitest.expect(step0).toBeDefined();

    if (step0 === undefined) return;

    const wrapped = Workspace.bootstrapStepPlan(
      step0,
      resolved.worktree?.shell,
      '/repo/feat/000-test',
    );

    Vitest.expect(wrapped).toEqual({
      binary: 'nix',
      args: ['develop', '--command', 'bun', 'install'],
      cwd: '/repo/feat/000-test',
    });
    const direct = Workspace.bootstrapStepPlan(step0, undefined, '/repo/feat/000-test');
    Vitest.expect(direct).toEqual({
      binary: 'bun',
      args: ['install'],
      cwd: '/repo/feat/000-test',
    });
  });

  Vitest.it('resolves argv-form and object-form worktree.bootstrap steps cleanly', () => {
    const resolved = Workspace.resolveOwnConfig(
      {
        worktree: {
          bootstrap: [
            ['direnv', 'allow'],
            { name: 'install', cmd: ['bun', 'install'] },
            { cmd: ['bun', 'run', 'build'] },
          ],
        },
      },
      'repo',
      () => undefined,
    );

    Vitest.expect(resolved.worktree?.bootstrap).toEqual([
      { name: 'direnv allow', cmd: ['direnv', 'allow'] },
      { name: 'install', cmd: ['bun', 'install'] },
      { name: 'bun run build', cmd: ['bun', 'run', 'build'] },
    ]);
  });

  Vitest.it(
    'validates strict WorkspaceName schema (plain kebab-case and issue-prefixed kebab-case)',
    () => {
      for (const valid of [
        'this-is-my-new-worktree',
        'demo',
        'a1-b2-c3',
        '52/this-is-a-name',
        '123/fix-sync',
        '0/x',
      ]) {
        const parsed = Workspace.parseWorkspaceName(valid);
        Vitest.expect(parsed.ok, valid).toBe(true);
      }

      for (const invalid of [
        '',
        'My-Worktree',
        'feat/my-worktree',
        '52/',
        '/my-worktree',
        '52/a/b',
        'my_worktree',
        'my worktree',
        '-leading',
        'trailing-',
        'double--dash',
        '52/-bad',
      ]) {
        const parsed = Workspace.parseWorkspaceName(invalid);
        Vitest.expect(parsed.ok, invalid).toBe(false);
      }
    },
  );

  Vitest.it(
    'derives canonical in-repo worktree paths and branches flattening issue/slug to issue-slug',
    () => {
      const withIssue = Workspace.parseWorkspaceName('52/workspace-providers');
      const plain = Workspace.parseWorkspaceName('my-refactor');
      Vitest.expect(withIssue.ok).toBe(true);
      Vitest.expect(plain.ok).toBe(true);

      if (!withIssue.ok || !plain.ok) return;

      Vitest.expect(Workspace.workspaceFolderSlug(withIssue.value)).toBe('52-workspace-providers');
      Vitest.expect(Workspace.workspaceBranch('feat', withIssue.value)).toBe(
        'feat/52-workspace-providers',
      );
      Vitest.expect(
        Workspace.resolveWorktreePath(
          { kind: 'bare', repoRoot: '/home/dev/montflow' },
          'feat',
          withIssue.value,
        ),
      ).toBe('/home/dev/montflow/feat/52-workspace-providers');
      Vitest.expect(
        Workspace.resolveWorktreePath(
          { kind: 'plain', repoRoot: '/home/dev/repo', worktreesDir: '.worktrees' },
          'refactor',
          plain.value,
        ),
      ).toBe('/home/dev/repo/.worktrees/refactor/my-refactor');

      Vitest.expect(Workspace.parseWorktreeType('fix').ok).toBe(true);
      Vitest.expect(Workspace.parseWorktreeType('unknown').ok).toBe(false);
    },
  );

  Vitest.it('builds herdr-app local and remote new-space plans and parses hc JSON outputs', () => {
    const validName = Workspace.parseWorkspaceName('52/workspace-providers');
    Vitest.expect(validName.ok).toBe(true);

    if (!validName.ok) return;

    const freshSpace = Workspace.generateHerdrSpaceId();
    Vitest.expect(freshSpace).toMatch(/^sp[0-9a-f]{32}$/);

    const localOpen = Workspace.herdrAppLocalOpenPlan(
      { cwd: '/repo/wt', name: validName.value, focus: false },
      {},
    );

    Vitest.expect(localOpen.binary).toBe('herdr-app');
    Vitest.expect(localOpen.args).toEqual([
      'do',
      'space.new',
      '--name',
      '52/workspace-providers',
      '--folder',
      '/repo/wt',
      '--focus',
      'false',
    ]);

    const localSpawn = Workspace.herdrAppLocalSpawnPlan(
      {
        cwd: '/repo/wt',
        name: validName.value,
        focus: true,
        command: 'claude',
        args: ['--model', 'opus'],
        prompt: 'Ship it',
      },
      {},
    );

    Vitest.expect(localSpawn.binary).toBe('herdr-app');
    Vitest.expect(localSpawn.args).toEqual([
      'do',
      'space.new',
      '--name',
      '52/workspace-providers',
      '--folder',
      '/repo/wt',
      '--argv',
      '["claude","--model","opus"]',
      '--task',
      'Ship it',
      '--focus',
      'true',
    ]);

    const remoteOpen = Workspace.herdrAppRemoteOpenPlan(
      { cwd: '/repo/wt', name: validName.value, focus: false },
      freshSpace,
      {},
    );

    Vitest.expect(remoteOpen.binary).toBe('hc');
    Vitest.expect(remoteOpen.args).toEqual([
      'run',
      '--bg',
      '--outlive-parent',
      '--no-parent',
      '--keep',
      '--cwd',
      '/repo/wt',
      '--label',
      `herdr.space=${freshSpace}`,
      '--label',
      'workspace=52/workspace-providers',
    ]);

    const remoteSpawn = Workspace.herdrAppRemoteSpawnPlan(
      {
        cwd: '/repo/wt',
        name: validName.value,
        focus: false,
        command: 'claude',
        args: ['--model', 'opus'],
        prompt: 'Ship it',
      },
      freshSpace,
      {},
    );

    Vitest.expect(remoteSpawn.args).toEqual([
      'run',
      '--bg',
      '--outlive-parent',
      '--no-parent',
      '--keep',
      '--cwd',
      '/repo/wt',
      '--label',
      `herdr.space=${freshSpace}`,
      '--label',
      'workspace=52/workspace-providers',
      'claude',
      '--model',
      'opus',
      'Ship it',
    ]);

    const matched = Workspace.parseHerdrTerminalsForCwd(
      toJson({
        terminals: [
          { address: 't1', cwd: '/repo/wt/', state: 'live' },
          { address: 't2', cwd: '/repo/wt', state: 'live' },
          { address: 't3', cwd: '/repo/wt', state: 'finished' },
          { address: 't4', cwd: '/other', state: 'live' },
        ],
      }),
      '/repo/wt',
      't2',
    );

    Vitest.expect(matched).toEqual(['t1']);
  });

  Vitest.it('builds herdr-tui plans and parses workspace creation output', () => {
    const validName = Workspace.parseWorkspaceName('52/demo');
    Vitest.expect(validName.ok).toBe(true);

    if (!validName.ok) return;

    const open = Workspace.herdrTuiOpenPlan(
      { cwd: '/repo/wt', name: validName.value, focus: false },
      {},
    );

    Vitest.expect(open.binary).toBe('herdr');
    Vitest.expect(open.args).toEqual([
      'workspace',
      'create',
      '--cwd',
      '/repo/wt',
      '--label',
      '52/demo',
      '--no-focus',
    ]);

    const parsed = Workspace.parseHerdrTuiCreateOutput(
      toJson({ workspace_id: 'ws-1', pane_id: 'p-2' }),
    );

    Vitest.expect(parsed).toEqual({ workspaceId: 'ws-1', paneId: 'p-2' });
  });

  Vitest.it('builds github and linear plans and parses outputs', () => {
    const ghCreate = Workspace.githubCreatePlan(
      {
        title: 'Add providers',
        body: 'Details',
        labels: ['enhancement'],
        assignees: ['@me'],
        repo: 'montflow/montflow',
      },
      '/repo',
      {},
    );

    Vitest.expect(ghCreate.binary).toBe('gh');
    Vitest.expect(ghCreate.args).toEqual([
      'issue',
      'create',
      '--title',
      'Add providers',
      '--body',
      'Details',
      '--label',
      'enhancement',
      '--assignee',
      '@me',
      '--repo',
      'montflow/montflow',
    ]);

    const createdGh = Workspace.parseGithubCreatedIssue(
      'https://github.com/montflow/montflow/issues/52\n',
      'GitHub Issues (gh)',
      'Add providers',
    );

    Vitest.expect(createdGh.id).toBe('#52');
    Vitest.expect(createdGh.url).toBe('https://github.com/montflow/montflow/issues/52');

    const viewedGh = Workspace.parseGithubViewedIssue(
      toJson({
        number: 52,
        title: 'Providers',
        state: 'OPEN',
        url: 'https://github.com/montflow/montflow/issues/52',
        body: 'Spec',
        labels: [{ name: 'feat' }],
        assignees: [{ login: 'daniel' }],
      }),
      'GitHub Issues (gh)',
      '52',
    );

    Vitest.expect(viewedGh.id).toBe('#52');
    Vitest.expect(viewedGh.labels).toEqual(['feat']);
    Vitest.expect(viewedGh.assignees).toEqual(['daniel']);

    const linCreate = Workspace.linearCreatePlan(
      { title: 'Fix sync', body: 'Broken', labels: ['bug'], assignees: ['daniel'] },
      '/repo',
      { LINEAR_TEAM: 'ENG' },
    );

    Vitest.expect(linCreate.binary).toBe('linear');
    Vitest.expect(linCreate.args).toEqual([
      'issue',
      'create',
      '--title',
      'Fix sync',
      '--description',
      'Broken',
      '--team',
      'ENG',
      '--label',
      'bug',
      '--assignee',
      'daniel',
      '--no-interactive',
    ]);

    const viewedLinear = Workspace.parseLinearViewedIssue(
      toJson({
        identifier: 'ENG-42',
        title: 'Fix sync',
        state: { name: 'In Progress' },
        url: 'https://linear.app/team/issue/ENG-42',
        labels: [{ name: 'bug' }],
        assignee: { name: 'Daniel' },
      }),
      'Linear (linear)',
      'ENG-42',
    );

    Vitest.expect(viewedLinear.id).toBe('ENG-42');
    Vitest.expect(viewedLinear.state).toBe('In Progress');
    Vitest.expect(viewedLinear.labels).toEqual(['bug']);
    Vitest.expect(viewedLinear.assignees).toEqual(['Daniel']);
  });

  Vitest.it(
    'builds custom script plans with MF_MODE_* env contract and parses JSON/text output',
    () => {
      const plan = Workspace.scriptSlotPlan(
        {
          kind: 'script',
          slot: 'issue.create',
          script: './scripts/jira.sh',
          resolvedPath: '/repo/scripts/jira.sh',
          args: ['--project', 'MF'],
          env: { JIRA_BASE: 'https://jira.example.com' },
          source: '/repo/.agents/@montflow/config.json',
        },
        {
          domain: 'issue',
          providerName: 'jira-internal',
          providerLabel: 'Internal Jira',
          root: '/repo',
          extraEnv: { MF_MODE_ISSUE_TITLE: 'Ship providers' },
          extraArgs: [],
        },
      );

      Vitest.expect(plan.binary).toBe('/repo/scripts/jira.sh');
      Vitest.expect(plan.args).toEqual(['--project', 'MF']);
      Vitest.expect(plan.env?.['MF_MODE_SLOT']).toBe('issue.create');
      Vitest.expect(plan.env?.['MF_MODE_PROVIDER']).toBe('jira-internal');
      Vitest.expect(plan.env?.['MF_MODE_PROVIDER_LABEL']).toBe('Internal Jira');
      Vitest.expect(plan.env?.['JIRA_BASE']).toBe('https://jira.example.com');

      const jsonIssue = Workspace.parseScriptIssueOutput(
        toJson({
          id: 'MF-9',
          title: 'Ship providers',
          state: 'TODO',
          url: 'https://jira.example.com/browse/MF-9',
        }),
        'jira-internal',
        'Internal Jira',
        '',
      );

      Vitest.expect(jsonIssue.id).toBe('MF-9');
      Vitest.expect(jsonIssue.url).toBe('https://jira.example.com/browse/MF-9');
    },
  );
});
