import { Effect, Option } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';
import { ChildProcessSpawner } from 'effect/process';
import {
  PAYLOAD_DOCTOR_OUTPUT,
  checkFailed,
  defineCommand,
  defineOutput,
  payloadDoctorRows,
  respond,
  usage,
  type CommandFailure,
  type OutputFlags,
  type Row,
} from '@montflow/cli';
import { optionalBoolean, optionalString } from '@montflow/version/cli';
import { Pr, Research, type Workspace } from '../../modules/index.js';
import { Roles } from '../../modules/index.js';
import * as Engines from './engines.apps.module.js';
import * as PrEngines from './pr-engines.apps.module.js';
import * as Records from './records.apps.module.js';
import * as ReportEngines from './report-engines.apps.module.js';
import * as ResearchEngines from './research-engines.apps.module.js';
import * as WorkspaceEngines from './workspace-engines.apps.module.js';
import { byName, namesOnly, nameFlag, namesOnlyFlag } from './query.apps.module.js';

const exitWith = (code: number) =>
  Effect.sync(() => {
    process.exitCode = code;
  });

const dirFlag = optionalString('dir', 'Workspace root. Defaults to the working directory.');

/** The statuses `doctor` reports for an artifact that `--status` can keep. */
const DOCTOR_STATUSES: ReadonlyArray<string> = ['ok', 'stale', 'missing'];

const rootOf = (dir: Option.Option<string>): string => Option.getOrUndefined(dir) ?? process.cwd();

/** An engine refusal (a displayable string) as a failed check, with the exact next command. */
const failWith =
  (fix: string) =>
  (message: string): CommandFailure =>
    checkFailed(message, fix);

/** Preserve the template bytes so the output can be redirected into a PR body file. */
const writeRaw = (text: string): Effect.Effect<void> =>
  Effect.sync(() => {
    process.stdout.write(text);
  });

const ROLES_DESCRIPTION =
  'Which harness and model run each role, from mode.roles in the committed .agents/@montflow/config.json. Bare `roles` is `roles show`.';

/** The role list: `roles` and `roles show`. */
const showRoles = (
  dir: Option.Option<string>,
  output: OutputFlags,
  name: Option.Option<string>,
  onlyNames: boolean,
) =>
  Effect.gen(function* () {
    const printed = yield* namesOnly(output, 'role', onlyNames);

    const rows = yield* Engines.show(rootOf(dir)).pipe(
      Effect.mapError(failWith('mf mode roles verify')),
    );

    yield* respond(
      Records.ROLES_OUTPUT,
      Records.roleRows(byName(rows, name, (row) => row.role)),
      printed,
    );
  });

const failIfErrors = (errors: number, subject: string, fix: string) =>
  errors > 0
    ? Effect.fail(checkFailed(`${subject} has ${errors} error${errors === 1 ? '' : 's'}`, fix))
    : Effect.void;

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

const printAction = (output: OutputFlags) => (result: Workspace.WorkspaceActionResult) =>
  respond(Records.ACTION_OUTPUT, [Records.actionRow(result)], output);

const printIssue = (output: OutputFlags) => (result: WorkspaceEngines.IssueCommandResult) =>
  respond(Records.ISSUE_OUTPUT, [Records.issueRow(result)], output);

export const makeCommand = () => {
  const harnessFlag = optionalString(
    'harness',
    `The harness you are running in (${Roles.HARNESSES.join(', ')}). Detected when omitted.`,
  );

  const roleArgument = Argument.String('role').pipe(
    Argument.withDescription(`Role name: ${Roles.ROLES.join(', ')}.`),
  );

  const showCommand = defineCommand(
    'show',
    {
      description: 'Print every role: its seats as specs, or `default`.',
      output: Records.ROLES_OUTPUT,
      config: { name: nameFlag, namesOnly: namesOnlyFlag, dir: dirFlag },
    },
    (input) => showRoles(input.dir, input.output, input.name, input.namesOnly),
  );

  const setCommand = defineCommand(
    'set',
    {
      description: 'Set one role’s seats. Refuses a combination its harness rejects.',
      output: Records.CHANGED_OUTPUT,
      config: {
        role: roleArgument,
        seat: Flag.String('seat').pipe(
          Flag.withDescription(
            'One seat: candidates in preference order, `harness:model[:effort]`, comma-separated. Repeat for each seat of a panel.',
          ),
          Flag.atLeast(1),
        ),
        dir: dirFlag,
      },
    },
    (input) =>
      Engines.set(rootOf(input.dir), input.role, input.seat).pipe(
        Effect.mapError(failWith('mf mode roles set --help')),
        Effect.flatMap((row) =>
          respond(Records.CHANGED_OUTPUT, [Records.changedRow(row)], input.output),
        ),
      ),
  );

  const unsetCommand = defineCommand(
    'unset',
    {
      description: 'Remove one role, so it resolves to the mf mode defaults.',
      output: Records.CHANGED_OUTPUT,
      config: { role: roleArgument, dir: dirFlag },
    },
    (input) =>
      Engines.unset(rootOf(input.dir), input.role).pipe(
        Effect.mapError(failWith('mf mode roles verify')),
        Effect.flatMap((row) =>
          respond(Records.CHANGED_OUTPUT, [Records.changedRow(row)], input.output),
        ),
      ),
  );

  // Principles and playbooks have their own verify commands. This checks roles and workspace config.
  const verifyCommand = defineCommand(
    'verify',
    {
      description:
        'Check every candidate against what its harness accepts: one record per finding, or one `ok` record. Non-zero on any error.',
      output: Records.VERIFY_OUTPUT,
      config: { dir: dirFlag },
    },
    (input) =>
      Effect.gen(function* () {
        const report = yield* Engines.verify(rootOf(input.dir)).pipe(
          Effect.mapError(failWith('mf mode roles verify')),
        );

        yield* respond(Records.VERIFY_OUTPUT, Records.rolesVerifyRows(report), input.output);
        yield* failIfErrors(report.errorCount, 'mode.roles', 'mf mode roles verify');
      }),
  );

  const resolveCommand = defineCommand(
    'resolve',
    {
      description:
        'Resolve a role’s seats from this harness: each is `native` (spawn it here), `dispatch` (run `mf mode dispatch`), or `dropped`.',
      output: Records.RESOLVE_OUTPUT,
      config: { role: roleArgument, harness: harnessFlag, dir: dirFlag },
    },
    (input) =>
      Engines.resolve(rootOf(input.dir), input.role, Option.getOrUndefined(input.harness)).pipe(
        Effect.mapError(
          failWith(`mf mode roles resolve ${input.role} --harness <${Roles.HARNESSES.join('|')}>`),
        ),
        Effect.flatMap((resolution) =>
          respond(Records.RESOLVE_OUTPUT, Records.resolveRows(resolution), input.output),
        ),
      ),
  );

  const rolesCommand = defineCommand(
    'roles',
    {
      description: ROLES_DESCRIPTION,
      output: Records.ROLES_OUTPUT,
      config: { name: nameFlag, namesOnly: namesOnlyFlag, dir: dirFlag },
    },
    (input) => showRoles(input.dir, input.output, input.name, input.namesOnly),
  ).pipe(
    Command.withSubcommands([showCommand, setCommand, unsetCommand, verifyCommand, resolveCommand]),
  );

  const doctorCommand = defineCommand(
    'doctor',
    {
      description:
        'Install or verify everything mf mode ships: skills (.agents/skills), profiles (.agents/@montflow/profiles), principles (.agents/@montflow/principles) and playbooks (.agents/@montflow/playbooks). One record per artifact, user artifacts last.',
      output: PAYLOAD_DOCTOR_OUTPUT,
      config: {
        check: optionalBoolean('check', 'Report only; write nothing. Non-zero when unhealthy.'),
        status: optionalString(
          'status',
          'Keep only artifacts with this status: ok, stale, or missing. Use with --check, which reports these statuses.',
        ),
        name: nameFlag,
        namesOnly: namesOnlyFlag,
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        const status = Option.getOrUndefined(input.status);

        // Flags are checked before the engine runs: without --check, doctor writes.
        if (status !== undefined && !DOCTOR_STATUSES.includes(status)) {
          return yield* Effect.fail(
            usage(`unknown status: ${status}`, `--status ${DOCTOR_STATUSES.join('|')}`),
          );
        }

        const printed = yield* namesOnly(input.output, 'name', input.namesOnly);

        const result = yield* Engines.doctor(rootOf(input.dir), input.check);

        const rows = payloadDoctorRows(result).filter(
          (row) => status === undefined || row.status === status,
        );

        yield* respond(
          PAYLOAD_DOCTOR_OUTPUT,
          byName(rows, input.name, (row) => row.name),
          printed,
        );

        if (!result.healthy) {
          const blocked = result.payloads.find((payload) => payload.failure !== undefined);

          return yield* Effect.fail(
            checkFailed(
              `mf-mode skills, profiles, principles and playbooks are not usable (status=${result.status})`,
              blocked?.failure?.fix ?? `${Engines.INVOCATION} doctor`,
            ),
          );
        }
      }),
  );

  const verifyAllCommand = defineCommand(
    'verify',
    {
      description:
        'Verify everything mf mode owns: roles and workspace config. One record per finding, or one `ok` record per section. Non-zero on any error.',
      output: Records.VERIFY_ALL_OUTPUT,
      config: { dir: dirFlag },
    },
    (input) =>
      Effect.gen(function* () {
        const root = rootOf(input.dir);

        type Finding = Omit<Row<typeof Records.VERIFY_ALL_OUTPUT>, 'section'>;

        const sections: ReadonlyArray<{
          readonly name: string;
          readonly fix: string;
          readonly run: Effect.Effect<
            { readonly rows: ReadonlyArray<Finding>; readonly errors: number },
            string,
            FileSystem | Path | ChildProcessSpawner.ChildProcessSpawner
          >;
        }> = [
          {
            name: 'roles',
            fix: 'mf mode roles verify',
            run: Engines.verify(root).pipe(
              Effect.map((report) => ({
                rows: Records.rolesVerifyRows(report),
                errors: report.errorCount,
              })),
              Effect.provide(Engines.StoreLive),
            ),
          },
          {
            name: 'workspace',
            fix: 'mf mode workspace verify',
            run: WorkspaceEngines.verify(root, { allowUnconfigured: true }).pipe(
              Effect.map((report) => ({
                rows: Records.workspaceVerifyRows(report),
                errors: report.errorCount,
              })),
              Effect.provide(Engines.Live),
            ),
          },
        ];

        const rows: Array<Row<typeof Records.VERIFY_ALL_OUTPUT>> = [];
        const failed: Array<{ readonly name: string; readonly fix: string }> = [];

        for (const section of sections) {
          const outcome = yield* section.run.pipe(
            Effect.catch((message) =>
              Effect.succeed({
                rows: [{ level: 'error', path: '', message, fix: section.fix }],
                errors: 1,
              }),
            ),
          );

          rows.push(...outcome.rows.map((row) => ({ section: section.name, ...row })));

          if (outcome.errors > 0) failed.push(section);
        }

        yield* respond(Records.VERIFY_ALL_OUTPUT, rows, input.output);

        const [first] = failed;

        if (first !== undefined) {
          return yield* Effect.fail(
            checkFailed(
              `verify failed in ${failed.map((section) => section.name).join(', ')}`,
              first.fix,
            ),
          );
        }
      }),
  );

  const dispatchCommand = defineCommand(
    'dispatch',
    {
      description:
        'Run one dispatch seat headless on the harness it resolves to, as a profile (default mf-mode-generic-worker). Its report is printed on stdout, raw, and the command exits with the worker’s code. Only --dry-run prints a record. Refuses a native or dropped seat.',
      output: Records.DISPATCH_OUTPUT,
      config: {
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
    },
    (input) =>
      Engines.dispatch(rootOf(input.dir), {
        role: input.role,
        seat: input.seat,
        brief: input.brief,
        profile: input.profile,
        access: input.readOnly ? 'read-only' : 'write',
        harness: Option.getOrUndefined(input.harness),
        dryRun: input.dryRun,
      }).pipe(
        Effect.mapError(failWith(`mf mode roles resolve ${input.role}`)),
        Effect.flatMap((result) =>
          result.exitCode === undefined
            ? respond(Records.DISPATCH_OUTPUT, [Records.dispatchRow(result)], input.output)
            : result.exitCode === 0
              ? Effect.void
              : exitWith(result.exitCode),
        ),
      ),
  );

  const reportCommand = defineCommand(
    'report',
    {
      description:
        'Render an mf-mode-observe trace into <name>.report.html, plus a PNG of its summary and a PDF of the page when a Chromium-family browser is found. Prints one record naming the files. A missing browser skips the images and still exits 0.',
      output: Records.REPORT_OUTPUT,
      config: {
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
    },
    (input) =>
      ReportEngines.report({
        root: rootOf(input.dir),
        trace: input.trace,
        out: Option.getOrUndefined(input.out),
        title: Option.getOrUndefined(input.title),
        browser: Option.getOrUndefined(input.browser),
        images: !input.noImages,
      }).pipe(
        Effect.mapError(failWith(`mf mode report ${input.trace} --no-images`)),
        Effect.flatMap((result) =>
          respond(Records.REPORT_OUTPUT, [Records.reportRow(result)], input.output),
        ),
      ),
  );

  const prTemplateCommand = defineCommand(
    'template',
    {
      description:
        'Print the PR body skeleton: every section of the standard, in order. Raw Markdown: ignores --json, --fields, and --count.',
      output: defineOutput({}),
      config: {},
    },
    () => writeRaw(Pr.template()),
  );

  const prCheckCommand = defineCommand(
    'check',
    {
      description:
        'Hold a PR body to the standard before publishing: one record per error (non-zero exit) or hint, each with its fix.',
      output: Records.PR_CHECK_OUTPUT,
      config: {
        bodyFile: Flag.String('body-file').pipe(Flag.withDescription('File holding the PR body.')),
        title: optionalString('title', 'The PR title, checked as Conventional Commits.'),
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        const title = Option.getOrUndefined(input.title);
        const again = `mf mode pr check --body-file ${input.bodyFile}${title === undefined ? '' : ' --title <title>'}`;

        const report = yield* PrEngines.check({
          root: rootOf(input.dir),
          bodyFile: input.bodyFile,
          title,
        }).pipe(Effect.mapError(failWith(again)));

        yield* respond(Records.PR_CHECK_OUTPUT, Records.prCheckRows(report), input.output);
        yield* failIfErrors(report.errors, 'the PR body', again);
      }),
  );

  const prCommand = Command.make('pr').pipe(
    Command.withDescription(
      'The PR body standard: `template` prints the skeleton, `check` holds a body to it.',
    ),
    Command.withSubcommands([prTemplateCommand, prCheckCommand]),
  );

  const WORKSPACE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

  const researchCheckCommand = defineCommand(
    'check',
    {
      description:
        'Check a research report and its ledgers under scratchpad/<workspace>/: the contract headings including What to spot-check, the line cap for the mode, placeholder markers, at least one Mermaid diagram and Markdown table, cited sources, claim labels and sources, conflict statuses, and local links.',
      output: Records.RESEARCH_CHECK_OUTPUT,
      config: {
        workspace: Flag.String('workspace').pipe(
          Flag.withDescription(
            'Workspace name: reads scratchpad/<workspace>/report.md and its ledgers.',
          ),
        ),
        mode: Flag.String('mode').pipe(
          Flag.withDescription('Research mode: light (120-line cap) or deep (250-line cap).'),
        ),
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        const { workspace, mode } = input;

        if (!WORKSPACE_NAME.test(workspace) || workspace.split('/').includes('..')) {
          return yield* Effect.fail(usage(`invalid workspace: ${workspace}`, '--workspace <name>'));
        }

        if (!Research.isMode(mode)) {
          return yield* Effect.fail(usage(`invalid mode: ${mode}`, '--mode light|deep'));
        }

        const root = rootOf(input.dir);
        const again = `mf mode research check --workspace ${workspace} --mode ${mode} --dir ${root}`;

        const result = yield* ResearchEngines.check(root, workspace, mode).pipe(
          Effect.mapError(failWith(again)),
        );

        yield* respond(
          Records.RESEARCH_CHECK_OUTPUT,
          Records.researchCheckRows(result, { mode, workspace }),
          input.output,
        );

        yield* failIfErrors(result.errors, 'the research report', again);
      }),
  );

  const researchCommand = Command.make('research').pipe(
    Command.withDescription(
      'The research report contract: check a report and its ledgers under scratchpad/<workspace>/ against the required headings and What to spot-check, line caps per mode, placeholders, at least one Mermaid diagram and Markdown table, cited sources, claim labels and sources, conflict statuses, and local links.',
    ),
    Command.withSubcommands([researchCheckCommand]),
  );

  const WORKSPACE_FIX = 'mf mode workspace verify';
  const ISSUE_FIX = 'mf mode issue resolve';

  /** One record per slot, filtered by `--name` (the slot name) and printed by `--names-only`. */
  const resolveWorkspace = (
    dir: Option.Option<string>,
    output: OutputFlags,
    name: Option.Option<string>,
    onlyNames: boolean,
  ) =>
    Effect.gen(function* () {
      const printed = yield* namesOnly(output, 'slot', onlyNames);

      const resolution = yield* WorkspaceEngines.resolveWorkspace(rootOf(dir)).pipe(
        Effect.mapError(failWith(WORKSPACE_FIX)),
      );

      yield* respond(
        Records.SLOTS_OUTPUT,
        byName(Records.slotRows('workspace', resolution), name, (row) => row.slot),
        printed,
      );
    });

  const workspaceResolveCommand = defineCommand(
    'resolve',
    {
      description:
        'Show the active workspace provider, label, source scope, and slot readiness: one record per slot. Halts loudly when unconfigured.',
      output: Records.SLOTS_OUTPUT,
      config: { name: nameFlag, namesOnly: namesOnlyFlag, dir: dirFlag },
    },
    (input) => resolveWorkspace(input.dir, input.output, input.name, input.namesOnly),
  );

  const workspaceVerifyCommand = defineCommand(
    'verify',
    {
      description:
        'Verify the merged workspace config (personal workspace.json + repo mode.workspace in .agents/@montflow/config.json): schema, extends chains, presets, and binary/script availability. One record per finding, or one `ok` record. Halts when unconfigured.',
      output: Records.VERIFY_OUTPUT,
      config: { dir: dirFlag },
    },
    (input) =>
      Effect.gen(function* () {
        const report = yield* WorkspaceEngines.verify(rootOf(input.dir)).pipe(
          Effect.mapError(failWith(WORKSPACE_FIX)),
        );

        yield* respond(Records.VERIFY_OUTPUT, Records.workspaceVerifyRows(report), input.output);
        yield* failIfErrors(report.errorCount, 'the workspace config', WORKSPACE_FIX);
      }),
  );

  const workspaceOpenCommand = defineCommand(
    'open',
    {
      description:
        'Create/surface a dedicated workspace for a worktree using the configured workspace provider (`workspace.open`). Auto-creates `<repo>/<type>/<issue>-<slug>` when `--cwd` is omitted.',
      output: Records.ACTION_OUTPUT,
      config: {
        name: workspaceNameFlag,
        type: worktreeTypeFlag,
        base: worktreeBaseFlag,
        cwd: optionalString(
          'cwd',
          'Explicit directory path. When omitted, creates/uses <repo>/<type>/<issue>-<slug> automatically.',
        ),
        focus: optionalBoolean(
          'focus',
          'Focus the opened workspace (default: keep current focus).',
        ),
        space: optionalString(
          'space',
          'Optional existing space id to join (default: create a new space).',
        ),
        noBootstrap: optionalBoolean(
          'no-bootstrap',
          'Skip configured worktree.bootstrap steps after creating a new worktree.',
        ),
        dryRun: optionalBoolean(
          'dry-run',
          'Print the resolved provider command without running it.',
        ),
        dir: dirFlag,
      },
    },
    (input) =>
      WorkspaceEngines.workspaceOpen(rootOf(input.dir), {
        cwd: Option.getOrUndefined(input.cwd),
        name: input.name,
        type: Option.getOrUndefined(input.type),
        base: Option.getOrUndefined(input.base),
        focus: input.focus,
        space: Option.getOrUndefined(input.space),
        noBootstrap: input.noBootstrap,
        dryRun: input.dryRun,
      }).pipe(Effect.mapError(failWith(WORKSPACE_FIX)), Effect.flatMap(printAction(input.output))),
  );

  const workspaceSpawnCommand = defineCommand(
    'spawn',
    {
      description:
        'Launch an interactive agent via the configured workspace provider (`agent.spawn`): `senior-researcher` when set, else `orchestrator`, else the harness you run in. Pass `--cwd` to launch in an existing directory such as the current worktree; auto-creates `<repo>/<type>/<issue>-<slug>` when omitted.',
      output: Records.ACTION_OUTPUT,
      config: {
        name: workspaceNameFlag,
        type: worktreeTypeFlag,
        base: worktreeBaseFlag,
        cwd: optionalString(
          'cwd',
          'Explicit directory path: launch in this existing directory (for example the current worktree) without creating a new git worktree or running bootstrap. When omitted, creates/uses <repo>/<type>/<issue>-<slug> automatically.',
        ),
        harness: optionalString(
          'harness',
          `The harness you run in, when it cannot be detected (${Roles.HARNESSES.join(', ')}).`,
        ),
        command: optionalString(
          'command',
          'Raw command to launch instead of the launch role harness (senior-researcher when set, else orchestrator) (escape hatch).',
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
        dryRun: optionalBoolean(
          'dry-run',
          'Print the resolved provider command without running it.',
        ),
        dir: dirFlag,
      },
    },
    (input) =>
      WorkspaceEngines.workspaceSpawn(rootOf(input.dir), {
        cwd: Option.getOrUndefined(input.cwd),
        name: input.name,
        type: Option.getOrUndefined(input.type),
        base: Option.getOrUndefined(input.base),
        command: Option.getOrUndefined(input.command),
        args: input.arg,
        prompt: Option.getOrUndefined(input.prompt),
        harness: Option.getOrUndefined(input.harness),
        focus: input.focus,
        space: Option.getOrUndefined(input.space),
        noBootstrap: input.noBootstrap,
        dryRun: input.dryRun,
      }).pipe(Effect.mapError(failWith(WORKSPACE_FIX)), Effect.flatMap(printAction(input.output))),
  );

  const workspaceCloseCommand = defineCommand(
    'close',
    {
      description:
        'Close a surfaced workspace or terminal via the configured workspace provider (`workspace.close`).',
      output: Records.ACTION_OUTPUT,
      config: {
        cwd: optionalString('cwd', 'Target worktree or directory path to match and close.'),
        id: optionalString('id', 'Explicit workspace or terminal id to close.'),
        dryRun: optionalBoolean(
          'dry-run',
          'Print the resolved provider command without running it.',
        ),
        dir: dirFlag,
      },
    },
    (input) =>
      WorkspaceEngines.workspaceClose(rootOf(input.dir), {
        cwd: Option.getOrUndefined(input.cwd),
        id: Option.getOrUndefined(input.id),
        dryRun: input.dryRun,
      }).pipe(Effect.mapError(failWith(WORKSPACE_FIX)), Effect.flatMap(printAction(input.output))),
  );

  const workspaceBootstrapCommand = defineCommand(
    'bootstrap',
    {
      description:
        'Run configured `worktree.bootstrap` commands (wrapped in `worktree.shell` when set) inside a worktree: one record per step; no steps prints nothing.',
      output: Records.BOOTSTRAP_OUTPUT,
      config: {
        cwd: optionalString('cwd', 'Target worktree directory. Defaults to workspace root.'),
        dryRun: optionalBoolean(
          'dry-run',
          'Print planned bootstrap commands without running them.',
        ),
        dir: dirFlag,
      },
    },
    (input) =>
      WorkspaceEngines.workspaceBootstrap(rootOf(input.dir), {
        cwd: Option.getOrUndefined(input.cwd),
        dryRun: input.dryRun,
      }).pipe(
        Effect.mapError(failWith(WORKSPACE_FIX)),
        Effect.flatMap((result) =>
          respond(Records.BOOTSTRAP_OUTPUT, Records.bootstrapRows(result), input.output),
        ),
      ),
  );

  const workspaceCommand = defineCommand(
    'workspace',
    {
      description:
        'Backend-agnostic workspace management (`open`, `spawn`, `close`, `bootstrap`, `resolve`, `verify`), backed by the personal workspace.json and the repo mode.workspace config. Bare `workspace` is `workspace resolve`.',
      output: Records.SLOTS_OUTPUT,
      config: { name: nameFlag, namesOnly: namesOnlyFlag, dir: dirFlag },
    },
    (input) => resolveWorkspace(input.dir, input.output, input.name, input.namesOnly),
  ).pipe(
    Command.withSubcommands([
      workspaceOpenCommand,
      workspaceSpawnCommand,
      workspaceCloseCommand,
      workspaceBootstrapCommand,
      workspaceResolveCommand,
      workspaceVerifyCommand,
    ]),
  );

  /** One record per slot, filtered by `--name` (the slot name) and printed by `--names-only`. */
  const resolveIssue = (
    dir: Option.Option<string>,
    output: OutputFlags,
    name: Option.Option<string>,
    onlyNames: boolean,
  ) =>
    Effect.gen(function* () {
      const printed = yield* namesOnly(output, 'slot', onlyNames);

      const resolution = yield* WorkspaceEngines.resolveIssue(rootOf(dir)).pipe(
        Effect.mapError(failWith(WORKSPACE_FIX)),
      );

      yield* respond(
        Records.SLOTS_OUTPUT,
        byName(Records.slotRows('issue', resolution), name, (row) => row.slot),
        printed,
      );
    });

  const issueResolveCommand = defineCommand(
    'resolve',
    {
      description:
        'Show the active issue-tracker provider, label, source scope, and slot readiness: one record per slot. Halts loudly when unconfigured.',
      output: Records.SLOTS_OUTPUT,
      config: { name: nameFlag, namesOnly: namesOnlyFlag, dir: dirFlag },
    },
    (input) => resolveIssue(input.dir, input.output, input.name, input.namesOnly),
  );

  const issueCreateCommand = defineCommand(
    'create',
    {
      description:
        'Create a tracking issue through the configured issue-tracker provider (`issue.create`). Halts loudly when unconfigured.',
      output: Records.ISSUE_OUTPUT,
      config: {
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
        dryRun: optionalBoolean(
          'dry-run',
          'Print the resolved provider command without running it.',
        ),
        dir: dirFlag,
      },
    },
    (input) =>
      WorkspaceEngines.issueCreate(rootOf(input.dir), {
        title: input.title,
        body: Option.getOrUndefined(input.body),
        bodyFile: Option.getOrUndefined(input.bodyFile),
        labels: input.label,
        assignees: input.assignee,
        repo: Option.getOrUndefined(input.repo),
        team: Option.getOrUndefined(input.team),
        dryRun: input.dryRun,
      }).pipe(Effect.mapError(failWith(ISSUE_FIX)), Effect.flatMap(printIssue(input.output))),
  );

  const issueViewCommand = defineCommand(
    'view',
    {
      description:
        'Read or resolve an existing issue through the configured issue-tracker provider (`issue.view`).',
      output: Records.ISSUE_OUTPUT,
      config: {
        id: Argument.String('id').pipe(Argument.withDescription('Issue id, number, or URL.')),
        repo: optionalString('repo', 'Optional repository slug (for example owner/name).'),
        dryRun: optionalBoolean(
          'dry-run',
          'Print the resolved provider command without running it.',
        ),
        dir: dirFlag,
      },
    },
    (input) =>
      WorkspaceEngines.issueView(rootOf(input.dir), {
        id: input.id,
        repo: Option.getOrUndefined(input.repo),
        dryRun: input.dryRun,
      }).pipe(Effect.mapError(failWith(ISSUE_FIX)), Effect.flatMap(printIssue(input.output))),
  );

  const issueCommand = defineCommand(
    'issue',
    {
      description:
        'Backend-agnostic issue tracking (`create`, `view`, `resolve`), backed by the personal workspace.json and the repo mode.workspace config. Bare `issue` is `issue resolve`.',
      output: Records.SLOTS_OUTPUT,
      config: { name: nameFlag, namesOnly: namesOnlyFlag, dir: dirFlag },
    },
    (input) => resolveIssue(input.dir, input.output, input.name, input.namesOnly),
  ).pipe(Command.withSubcommands([issueCreateCommand, issueViewCommand, issueResolveCommand]));

  return Command.make('mode').pipe(
    Command.withDescription(
      'mf mode: roles and dispatch, backend-agnostic workspace and issue providers, run reports, the PR body standard, and the research report contract.',
    ),
    Command.withSubcommands([
      doctorCommand,
      rolesCommand,
      dispatchCommand,
      verifyAllCommand,
      reportCommand,
      prCommand,
      researchCommand,
      workspaceCommand,
      issueCommand,
    ]),
    Command.provide(Engines.Live),
  );
};
