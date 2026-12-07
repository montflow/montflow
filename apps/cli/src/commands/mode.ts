import { Console, Effect, Option } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';
import type * as ModePkg from '@montflow/mode';

const exitFailed = Effect.sync(() => {
  process.exitCode = 1;
});

const exitWith = (code: number) =>
  Effect.sync(() => {
    process.exitCode = code;
  });

const optionalString = (name: string, description: string) =>
  Flag.String(name).pipe(Flag.withDescription(description), Flag.optional);

const optionalBoolean = (name: string, description: string) =>
  Flag.Boolean(name).pipe(Flag.withDescription(description), Flag.withDefault(false));

const dirFlag = optionalString('dir', 'Workspace root. Defaults to the working directory.');
const humanFlag = optionalBoolean('human', 'Render readable tables and glyphs.');
const verboseFlag = optionalBoolean('verbose', 'Add detail to the same output.');

const rootOf = (dir: Option.Option<string>): string => Option.getOrUndefined(dir) ?? process.cwd();

const refuse = (message: string): Effect.Effect<void> =>
  Console.log(message).pipe(Effect.andThen(exitFailed));

const writeRaw = (text: string): Effect.Effect<void> =>
  Effect.sync(() => {
    process.stdout.write(text);
  });

const showConfig = { human: humanFlag, verbose: verboseFlag, dir: dirFlag };

const workspaceNameFlag = Flag.String('name').pipe(
  Flag.withDescription(
    'Workspace/space name: kebab-case slug (my-worktree) or issue-prefixed (52/my-worktree).',
  ),
);

const worktreeTypeFlag = optionalString(
  'type',
  'Worktree type prefix (feat, fix, hotfix, refactor, chore, docs, test, perf). Defaults to feat when --cwd is omitted.',
);

const worktreeBaseFlag = optionalString(
  'base',
  'Base git ref when auto-creating the canonical worktree. Defaults to origin/main.',
);

export const makeCommand = (pkg: typeof ModePkg) => {
  const { Pr, Roles } = pkg;
  const {
    Engines,
    PrEngines,
    PrRenderers,
    Renderers,
    ReportEngines,
    ReportRenderers,
    WorkspaceEngines,
    WorkspaceRenderers,
  } = pkg.Cli;

  const harnessFlag = optionalString(
    'harness',
    `The harness you are running in (${Roles.HARNESSES.join(', ')}). Detected when omitted.`,
  );
  const roleArgument = Argument.String('role').pipe(
    Argument.withDescription(`Role name: ${Roles.ROLES.join(', ')}.`),
  );

  const showHandler = (config: {
    readonly dir: Option.Option<string>;
    readonly human: boolean;
    readonly verbose: boolean;
  }) =>
    Engines.show(rootOf(config.dir)).pipe(
      Effect.matchEffect({
        onFailure: refuse,
        onSuccess: (rows) => Console.log(Renderers.show(rows, config)),
      }),
    );

  const showCommand = Command.make('show', showConfig, showHandler).pipe(
    Command.withDescription('Print every role: its seats as specs, or `default`.'),
  );

  const setCommand = Command.make(
    'set',
    {
      role: roleArgument,
      seat: Flag.String('seat').pipe(
        Flag.withDescription(
          'One seat: candidates in preference order, `harness:model[:effort]`, comma-separated. Repeat for each seat of a panel.',
        ),
        Flag.atLeast(1),
      ),
      dir: dirFlag,
    },
    (config) =>
      Engines.set(rootOf(config.dir), config.role, config.seat).pipe(
        Effect.matchEffect({
          onFailure: refuse,
          onSuccess: (row) => Console.log(Renderers.changed(row)),
        }),
      ),
  ).pipe(
    Command.withDescription('Set one role’s seats. Refuses a combination its harness rejects.'),
  );

  const unsetCommand = Command.make('unset', { role: roleArgument, dir: dirFlag }, (config) =>
    Engines.unset(rootOf(config.dir), config.role).pipe(
      Effect.matchEffect({
        onFailure: refuse,
        onSuccess: (row) => Console.log(Renderers.changed(row)),
      }),
    ),
  ).pipe(Command.withDescription('Remove one role, so it resolves to the mf mode defaults.'));

  const verifyCommand = Command.make(
    'verify',
    { human: humanFlag, verbose: verboseFlag, dir: dirFlag },
    (config) =>
      Effect.gen(function* () {
        const report = yield* Engines.verify(rootOf(config.dir));
        yield* Console.log(Renderers.verify(report, config));
        if (report.errorCount > 0) yield* exitFailed;
      }).pipe(Effect.catch(refuse)),
  ).pipe(
    Command.withDescription(
      'Check every candidate against what its harness accepts. Non-zero on any error.',
    ),
  );

  const resolveCommand = Command.make(
    'resolve',
    {
      role: roleArgument,
      harness: harnessFlag,
      human: humanFlag,
      verbose: verboseFlag,
      dir: dirFlag,
    },
    (config) =>
      Engines.resolve(rootOf(config.dir), config.role, Option.getOrUndefined(config.harness)).pipe(
        Effect.matchEffect({
          onFailure: refuse,
          onSuccess: (resolution) => Console.log(Renderers.resolve(resolution, config)),
        }),
      ),
  ).pipe(
    Command.withDescription(
      'Resolve a role’s seats from this harness: each is `native` (spawn it here), `dispatch` (run `mf mode dispatch`), or `dropped`.',
    ),
  );

  const rolesCommand = Command.make('roles', showConfig, showHandler).pipe(
    Command.withDescription(
      'Which harness and model run each role, from .agents/@montflow/mode/roles.json (git-ignored, per user). Bare `roles` is `roles show`.',
    ),
    Command.withSubcommands([showCommand, setCommand, unsetCommand, verifyCommand, resolveCommand]),
  );

  const doctorCommand = Command.make(
    'doctor',
    {
      check: optionalBoolean('check', 'Report only; write nothing. Non-zero when unhealthy.'),
      dir: dirFlag,
    },
    (config) =>
      Effect.gen(function* () {
        const result = yield* Engines.doctor(rootOf(config.dir), config.check);
        yield* Console.log(result.message);
        if (!result.healthy) yield* exitFailed;
      }),
  ).pipe(
    Command.withDescription(
      'Install or verify everything mf mode ships: skills (.agents/skills), profiles (.agents/@montflow/profiles), principles (.agents/@montflow/principles) and playbooks (.agents/@montflow/playbooks).',
    ),
  );

  const verifyAllCommand = Command.make(
    'verify',
    { human: humanFlag, verbose: verboseFlag, dir: dirFlag },
    (config) =>
      Effect.gen(function* () {
        const root = rootOf(config.dir);
        const sections: ReadonlyArray<{
          readonly name: string;
          readonly run: Effect.Effect<
            { readonly text: string; readonly errors: number },
            string,
            never
          >;
        }> = [
          {
            name: 'roles',
            run: Engines.verify(root).pipe(
              Effect.map((report) => ({
                text: Renderers.verify(report, config),
                errors: report.errorCount,
              })),
              Effect.provide(Engines.StoreLive),
            ),
          },
          {
            name: 'workspace',
            run: WorkspaceEngines.verify(root, { allowUnconfigured: true }).pipe(
              Effect.map((report) => ({
                text: WorkspaceRenderers.verify(report, config),
                errors: report.errorCount,
              })),
              Effect.provide(Engines.Live),
            ),
          },
        ];
        let failed = false;
        for (const section of sections) {
          yield* Console.log(`section=${section.name}`);
          const outcome = yield* section.run.pipe(
            Effect.catch((message) => Effect.succeed({ text: message, errors: 1 })),
          );
          yield* Console.log(outcome.text);
          if (outcome.errors > 0) failed = true;
        }
        if (failed) yield* exitFailed;
      }),
  ).pipe(
    Command.withDescription(
      'Verify everything mf mode owns: roles and workspace config. Non-zero on any error.',
    ),
  );

  const dispatchCommand = Command.make(
    'dispatch',
    {
      role: roleArgument,
      seat: Flag.Int('seat').pipe(
        Flag.withDescription('The seat number from `mf mode roles resolve`.'),
        Flag.withDefault(1),
      ),
      brief: Flag.String('brief').pipe(Flag.withDescription('File holding the kickoff brief.')),
      profile: Flag.String('profile').pipe(
        Flag.withDescription('Profile the worker runs as, or `none`.'),
        Flag.withDefault(Engines.DEFAULT_PROFILE),
      ),
      readOnly: optionalBoolean('read-only', 'The worker may read and run read-only tools only.'),
      harness: harnessFlag,
      dryRun: optionalBoolean('dry-run', 'Print the seat and the exact command; run nothing.'),
      dir: dirFlag,
    },
    (config) =>
      Engines.dispatch(rootOf(config.dir), {
        role: config.role,
        seat: config.seat,
        brief: config.brief,
        profile: config.profile,
        access: config.readOnly ? 'read-only' : 'write',
        harness: Option.getOrUndefined(config.harness),
        dryRun: config.dryRun,
      }).pipe(
        Effect.matchEffect({
          onFailure: refuse,
          onSuccess: (result) =>
            result.exitCode === undefined
              ? Console.log(Renderers.dispatchPlan(result))
              : result.exitCode === 0
                ? Effect.void
                : exitWith(result.exitCode),
        }),
      ),
  ).pipe(
    Command.withDescription(
      'Run one dispatch seat headless on the harness it resolves to, as a profile (default mf-mode-generic-worker). Its report is printed on stdout. Refuses a native or dropped seat.',
    ),
  );

  const reportCommand = Command.make(
    'report',
    {
      trace: Argument.String('trace').pipe(
        Argument.withDescription('The mf-mode-observe trace: one JSON event per line.'),
      ),
      out: optionalString('out', 'Directory for the files. Defaults to the trace’s directory.'),
      title: optionalString('title', 'Report title. Defaults to the run.start summary.'),
      browser: optionalString(
        'browser',
        'Chromium-family browser for the PNG and PDF. Found when omitted: MF_MODE_BROWSER, PATH, a Playwright headless shell, then /Applications.',
      ),
      noImages: optionalBoolean('no-images', 'Write the HTML only.'),
      dir: dirFlag,
    },
    (config) =>
      ReportEngines.report({
        root: rootOf(config.dir),
        trace: config.trace,
        out: Option.getOrUndefined(config.out),
        title: Option.getOrUndefined(config.title),
        browser: Option.getOrUndefined(config.browser),
        images: !config.noImages,
      }).pipe(
        Effect.matchEffect({
          onFailure: refuse,
          onSuccess: (result) => Console.log(ReportRenderers.report(result)),
        }),
      ),
  ).pipe(
    Command.withDescription(
      'Render an mf-mode-observe trace into <name>.report.html, plus a PNG of its summary and a PDF of the page when a Chromium-family browser is found. A missing browser skips the images and still exits 0.',
    ),
  );

  const prTemplateCommand = Command.make('template', {}, () => writeRaw(Pr.template())).pipe(
    Command.withDescription('Print the PR body skeleton: every section of the standard, in order.'),
  );

  const prCheckCommand = Command.make(
    'check',
    {
      bodyFile: Flag.String('body-file').pipe(Flag.withDescription('File holding the PR body.')),
      title: optionalString('title', 'The PR title, checked as Conventional Commits.'),
      human: humanFlag,
      dir: dirFlag,
    },
    (config) =>
      Effect.gen(function* () {
        const report = yield* PrEngines.check({
          root: rootOf(config.dir),
          bodyFile: config.bodyFile,
          title: Option.getOrUndefined(config.title),
        });
        yield* Console.log(Pr.render(report, { human: config.human }));
        if (report.errors > 0) yield* exitFailed;
      }).pipe(Effect.catch(refuse)),
  ).pipe(
    Command.withDescription(
      'Hold a PR body to the standard before publishing: errors (non-zero exit) and hints, each with its fix.',
    ),
  );

  const prAttachCommand = Command.make(
    'attach',
    {
      files: Argument.String('file').pipe(
        Argument.withDescription('Files to attach: report PNG and PDF, screenshots.'),
        Argument.variadic({ min: 1 }),
      ),
      branch: optionalString('branch', 'Assets branch. Defaults to assets/<current branch>.'),
      remote: Flag.String('remote').pipe(
        Flag.withDescription('Remote to push to.'),
        Flag.withDefault('origin'),
      ),
      repo: optionalString('repo', 'owner/name, when the remote URL is not on GitHub.'),
      dir: dirFlag,
    },
    (config) =>
      PrEngines.attach({
        root: rootOf(config.dir),
        files: config.files,
        branch: Option.getOrUndefined(config.branch),
        remote: config.remote,
        repo: Option.getOrUndefined(config.repo),
      }).pipe(
        Effect.matchEffect({
          onFailure: refuse,
          onSuccess: (result) => Console.log(PrRenderers.attached(result)),
        }),
      ),
  ).pipe(
    Command.withDescription(
      'Push files to an orphan assets branch on GitHub and print markdown that shows them in a PR body. Nothing reaches the PR’s own branch.',
    ),
  );

  const prCommand = Command.make('pr').pipe(
    Command.withDescription(
      'The PR body standard: `template` prints the skeleton, `check` holds a body to it, `attach` hosts proof files.',
    ),
    Command.withSubcommands([prTemplateCommand, prCheckCommand, prAttachCommand]),
  );

  const workspaceResolveHandler = (config: {
    readonly dir: Option.Option<string>;
    readonly human: boolean;
    readonly verbose: boolean;
  }) =>
    WorkspaceEngines.resolveWorkspace(rootOf(config.dir)).pipe(
      Effect.matchEffect({
        onFailure: refuse,
        onSuccess: (resolution) =>
          Console.log(WorkspaceRenderers.resolveWorkspace(resolution, config)),
      }),
    );

  const workspaceResolveCommand = Command.make(
    'resolve',
    { human: humanFlag, verbose: verboseFlag, dir: dirFlag },
    workspaceResolveHandler,
  ).pipe(
    Command.withDescription(
      'Show the active workspace provider, label, source scope, and slot readiness. Halts loudly when unconfigured.',
    ),
  );

  const workspaceVerifyCommand = Command.make(
    'verify',
    { human: humanFlag, verbose: verboseFlag, dir: dirFlag },
    (config) =>
      Effect.gen(function* () {
        const report = yield* WorkspaceEngines.verify(rootOf(config.dir));
        yield* Console.log(WorkspaceRenderers.verify(report, config));
        if (report.errorCount > 0) yield* exitFailed;
      }).pipe(Effect.catch(refuse)),
  ).pipe(
    Command.withDescription(
      'Verify merged global + repo workspace.json config: schema, extends chains, presets, and binary/script availability. Halts when unconfigured.',
    ),
  );

  const workspaceOpenCommand = Command.make(
    'open',
    {
      name: workspaceNameFlag,
      type: worktreeTypeFlag,
      base: worktreeBaseFlag,
      cwd: optionalString(
        'cwd',
        'Explicit directory path. When omitted, creates/uses <repo>/<type>/<issue>-<slug> automatically.',
      ),
      focus: optionalBoolean('focus', 'Focus the opened workspace (default: keep current focus).'),
      space: optionalString(
        'space',
        'Optional existing space id to join (default: create a new space).',
      ),
      noBootstrap: optionalBoolean(
        'no-bootstrap',
        'Skip configured worktree.bootstrap steps after creating a new worktree.',
      ),
      dryRun: optionalBoolean('dry-run', 'Print the resolved provider command without running it.'),
      dir: dirFlag,
    },
    (config) =>
      WorkspaceEngines.workspaceOpen(rootOf(config.dir), {
        cwd: Option.getOrUndefined(config.cwd),
        name: config.name,
        type: Option.getOrUndefined(config.type),
        base: Option.getOrUndefined(config.base),
        focus: config.focus,
        space: Option.getOrUndefined(config.space),
        noBootstrap: config.noBootstrap,
        dryRun: config.dryRun,
      }).pipe(
        Effect.matchEffect({
          onFailure: refuse,
          onSuccess: (result) => Console.log(WorkspaceRenderers.workspaceAction(result)),
        }),
      ),
  ).pipe(
    Command.withDescription(
      'Create/surface a dedicated workspace for a worktree using the configured workspace provider (`workspace.open`). Auto-creates `<repo>/<type>/<issue>-<slug>` when `--cwd` is omitted.',
    ),
  );

  const workspaceSpawnCommand = Command.make(
    'spawn',
    {
      name: workspaceNameFlag,
      type: worktreeTypeFlag,
      base: worktreeBaseFlag,
      cwd: optionalString(
        'cwd',
        'Explicit directory path. When omitted, creates/uses <repo>/<type>/<issue>-<slug> automatically.',
      ),
      harness: optionalString(
        'harness',
        `The harness you run in, when it cannot be detected (${Roles.HARNESSES.join(', ')}).`,
      ),
      command: optionalString(
        'command',
        'Raw command to launch instead of the orchestrator harness (escape hatch).',
      ),
      arg: Flag.String('arg').pipe(
        Flag.withDescription('Argument forwarded to --command. Repeatable; needs --command.'),
        Flag.between(0, 64),
      ),
      prompt: optionalString('prompt', 'Optional initial prompt passed to the launched agent.'),
      focus: optionalBoolean('focus', 'Focus the spawned terminal/workspace.'),
      space: optionalString(
        'space',
        'Optional existing space id to join (default: create a new space).',
      ),
      noBootstrap: optionalBoolean(
        'no-bootstrap',
        'Skip configured worktree.bootstrap steps after creating a new worktree.',
      ),
      dryRun: optionalBoolean('dry-run', 'Print the resolved provider command without running it.'),
      dir: dirFlag,
    },
    (config) =>
      WorkspaceEngines.workspaceSpawn(rootOf(config.dir), {
        cwd: Option.getOrUndefined(config.cwd),
        name: config.name,
        type: Option.getOrUndefined(config.type),
        base: Option.getOrUndefined(config.base),
        command: Option.getOrUndefined(config.command),
        args: config.arg,
        prompt: Option.getOrUndefined(config.prompt),
        harness: Option.getOrUndefined(config.harness),
        focus: config.focus,
        space: Option.getOrUndefined(config.space),
        noBootstrap: config.noBootstrap,
        dryRun: config.dryRun,
      }).pipe(
        Effect.matchEffect({
          onFailure: refuse,
          onSuccess: (result) => Console.log(WorkspaceRenderers.workspaceAction(result)),
        }),
      ),
  ).pipe(
    Command.withDescription(
      'Launch an interactive agent in a new dedicated workspace via the configured workspace provider (`agent.spawn`). Auto-creates `<repo>/<type>/<issue>-<slug>` when `--cwd` is omitted.',
    ),
  );

  const workspaceCloseCommand = Command.make(
    'close',
    {
      cwd: optionalString('cwd', 'Target worktree or directory path to match and close.'),
      id: optionalString('id', 'Explicit workspace or terminal id to close.'),
      dryRun: optionalBoolean('dry-run', 'Print the resolved provider command without running it.'),
      dir: dirFlag,
    },
    (config) =>
      WorkspaceEngines.workspaceClose(rootOf(config.dir), {
        cwd: Option.getOrUndefined(config.cwd),
        id: Option.getOrUndefined(config.id),
        dryRun: config.dryRun,
      }).pipe(
        Effect.matchEffect({
          onFailure: refuse,
          onSuccess: (result) => Console.log(WorkspaceRenderers.workspaceAction(result)),
        }),
      ),
  ).pipe(
    Command.withDescription(
      'Close a surfaced workspace or terminal via the configured workspace provider (`workspace.close`).',
    ),
  );

  const workspaceBootstrapCommand = Command.make(
    'bootstrap',
    {
      cwd: optionalString('cwd', 'Target worktree directory. Defaults to workspace root.'),
      dryRun: optionalBoolean('dry-run', 'Print planned bootstrap commands without running them.'),
      dir: dirFlag,
    },
    (config) =>
      WorkspaceEngines.workspaceBootstrap(rootOf(config.dir), {
        cwd: Option.getOrUndefined(config.cwd),
        dryRun: config.dryRun,
      }).pipe(
        Effect.matchEffect({
          onFailure: refuse,
          onSuccess: (result) => Console.log(WorkspaceRenderers.workspaceBootstrap(result)),
        }),
      ),
  ).pipe(
    Command.withDescription(
      'Run configured `worktree.bootstrap` commands (wrapped in `worktree.shell` when set) inside a worktree.',
    ),
  );

  const workspaceCommand = Command.make('workspace', showConfig, workspaceResolveHandler).pipe(
    Command.withDescription(
      'Backend-agnostic workspace management (`open`, `spawn`, `close`, `bootstrap`, `resolve`, `verify`), backed by global + repo workspace.json.',
    ),
    Command.withSubcommands([
      workspaceOpenCommand,
      workspaceSpawnCommand,
      workspaceCloseCommand,
      workspaceBootstrapCommand,
      workspaceResolveCommand,
      workspaceVerifyCommand,
    ]),
  );

  const issueResolveHandler = (config: {
    readonly dir: Option.Option<string>;
    readonly human: boolean;
    readonly verbose: boolean;
  }) =>
    WorkspaceEngines.resolveIssue(rootOf(config.dir)).pipe(
      Effect.matchEffect({
        onFailure: refuse,
        onSuccess: (resolution) => Console.log(WorkspaceRenderers.resolveIssue(resolution, config)),
      }),
    );

  const issueResolveCommand = Command.make(
    'resolve',
    { human: humanFlag, verbose: verboseFlag, dir: dirFlag },
    issueResolveHandler,
  ).pipe(
    Command.withDescription(
      'Show the active issue-tracker provider, label, source scope, and slot readiness. Halts loudly when unconfigured.',
    ),
  );

  const issueCreateCommand = Command.make(
    'create',
    {
      title: Flag.String('title').pipe(Flag.withDescription('Issue title.')),
      body: optionalString('body', 'Issue description/body text.'),
      bodyFile: optionalString('body-file', 'Read issue body text from a file.'),
      label: Flag.String('label').pipe(
        Flag.withDescription('Issue label. Repeatable.'),
        Flag.between(0, 32),
      ),
      assignee: Flag.String('assignee').pipe(
        Flag.withDescription('Issue assignee. Repeatable.'),
        Flag.between(0, 32),
      ),
      repo: optionalString('repo', 'Optional repository slug (for example owner/name).'),
      team: optionalString('team', 'Optional issue-tracker team key (for example ENG).'),
      json: optionalBoolean('json', 'Print the created issue as JSON.'),
      human: humanFlag,
      dryRun: optionalBoolean('dry-run', 'Print the resolved provider command without running it.'),
      dir: dirFlag,
    },
    (config) =>
      WorkspaceEngines.issueCreate(rootOf(config.dir), {
        title: config.title,
        body: Option.getOrUndefined(config.body),
        bodyFile: Option.getOrUndefined(config.bodyFile),
        labels: config.label,
        assignees: config.assignee,
        repo: Option.getOrUndefined(config.repo),
        team: Option.getOrUndefined(config.team),
        dryRun: config.dryRun,
      }).pipe(
        Effect.matchEffect({
          onFailure: refuse,
          onSuccess: (result) =>
            Console.log(
              WorkspaceRenderers.issueResult(result, {
                human: config.human,
                verbose: false,
                json: config.json,
              }),
            ),
        }),
      ),
  ).pipe(
    Command.withDescription(
      'Create a tracking issue through the configured issue-tracker provider (`issue.create`). Halts loudly when unconfigured.',
    ),
  );

  const issueViewCommand = Command.make(
    'view',
    {
      id: Argument.String('id').pipe(Argument.withDescription('Issue id, number, or URL.')),
      repo: optionalString('repo', 'Optional repository slug (for example owner/name).'),
      json: optionalBoolean('json', 'Print the issue record as JSON.'),
      human: humanFlag,
      dryRun: optionalBoolean('dry-run', 'Print the resolved provider command without running it.'),
      dir: dirFlag,
    },
    (config) =>
      WorkspaceEngines.issueView(rootOf(config.dir), {
        id: config.id,
        repo: Option.getOrUndefined(config.repo),
        dryRun: config.dryRun,
      }).pipe(
        Effect.matchEffect({
          onFailure: refuse,
          onSuccess: (result) =>
            Console.log(
              WorkspaceRenderers.issueResult(result, {
                human: config.human,
                verbose: false,
                json: config.json,
              }),
            ),
        }),
      ),
  ).pipe(
    Command.withDescription(
      'Read or resolve an existing issue through the configured issue-tracker provider (`issue.view`).',
    ),
  );

  const issueCommand = Command.make('issue', showConfig, issueResolveHandler).pipe(
    Command.withDescription(
      'Backend-agnostic issue tracking (`create`, `view`, `resolve`), backed by global + repo workspace.json.',
    ),
    Command.withSubcommands([issueCreateCommand, issueViewCommand, issueResolveCommand]),
  );

  return Command.make('mode').pipe(
    Command.withDescription(
      'mf mode: roles and dispatch, backend-agnostic workspace and issue providers, run reports, and the PR body standard.',
    ),
    Command.withSubcommands([
      doctorCommand,
      rolesCommand,
      dispatchCommand,
      verifyAllCommand,
      reportCommand,
      prCommand,
      workspaceCommand,
      issueCommand,
    ]),
    Command.provide(Engines.Live),
  );
};
