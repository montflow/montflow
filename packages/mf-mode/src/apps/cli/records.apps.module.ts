import { defineOutput, type Row } from '@montflow/cli';
import * as Roles from '../../modules/roles/index.js';
import type * as Pr from '../../modules/pr/index.js';
import type * as Research from '../../modules/research/index.js';
import type * as Workspace from '../../modules/workspace/index.js';
import type * as Engines from './engines.apps.module.js';
import type * as ReportEngines from './report-engines.apps.module.js';
import type * as WorkspaceEngines from './workspace-engines.apps.module.js';

/**
 * Output schemas for `mf mode` and the pure `engine result -> records` maps
 * behind them. Every command prints through `respond` from
 * `@montflow/cli`; nothing here formats text.
 */

// ---------------------------------------------------------------------------
// roles show / set / unset
// ---------------------------------------------------------------------------

export const ROLES_OUTPUT = defineOutput({
  role: { type: 'string', description: 'Role name.' },
  seats: {
    type: 'string',
    description:
      'Seats as `roles set --seat` specs, split by ` | `; `default` when the role is unset.',
  },
});

const seatsOf = (row: Engines.ShowRow): string =>
  row.seats === undefined ? 'default' : row.seats.map(Roles.formatSeat).join(' | ');

export const roleRows = (
  rows: ReadonlyArray<Engines.ShowRow>,
): ReadonlyArray<Row<typeof ROLES_OUTPUT>> =>
  rows.map((row) => ({ role: row.role, seats: seatsOf(row) }));

export const CHANGED_OUTPUT = defineOutput({
  action: { type: 'string', description: 'set or unset.' },
  role: { type: 'string', description: 'Role name.' },
  seats: {
    type: 'string',
    description: 'The role’s seats now; `default` when it resolves to the mf-mode defaults.',
  },
});

export const changedRow = (row: Engines.ShowRow): Row<typeof CHANGED_OUTPUT> => ({
  action: row.seats === undefined ? 'unset' : 'set',
  role: row.role,
  seats: seatsOf(row),
});

// ---------------------------------------------------------------------------
// verify (roles, workspace, and both)
// ---------------------------------------------------------------------------

const FINDING_FIELDS = {
  level: {
    type: 'string',
    description: 'error, warn, info (no file), or ok (no findings).',
  },
  path: { type: 'string', description: 'Where the finding is: a file, or a path inside one.' },
  message: { type: 'string', description: 'What is wrong, or what was checked.' },
  fix: { type: 'string', description: 'How to repair it, when known.' },
} as const;

export const VERIFY_OUTPUT = defineOutput(FINDING_FIELDS);

export const VERIFY_ALL_OUTPUT = defineOutput({
  section: { type: 'string', description: 'What was verified: roles or workspace.' },
  ...FINDING_FIELDS,
});

type Finding = Row<typeof VERIFY_OUTPUT>;

const levelOf = (severity: string): string => (severity === 'error' ? 'error' : 'warn');

/** A clean run still prints one record, so a section is never silent. */
const orOk = (rows: ReadonlyArray<Finding>, path: string): ReadonlyArray<Finding> =>
  rows.length > 0 ? rows : [{ level: 'ok', path, message: 'no issues', fix: '' }];

export const rolesVerifyRows = (report: Engines.VerifyReport): ReadonlyArray<Finding> =>
  orOk(
    [
      ...(report.exists
        ? []
        : [
            {
              level: 'info',
              path: report.path,
              message: 'No mode.roles in the config: every role uses its defaults.',
              fix: '',
            },
          ]),
      ...report.issues.map((issue) => ({
        level: levelOf(issue.severity),
        path: issue.path,
        message: issue.message,
        fix: '',
      })),
    ],
    report.path,
  );

export const workspaceVerifyRows = (
  report: WorkspaceEngines.WorkspaceVerifyReport,
): ReadonlyArray<Finding> =>
  orOk(
    [
      ...(report.configured
        ? []
        : [
            {
              level: 'info',
              path: report.paths.repoPath,
              message: `No workspace config: no mode.workspace in ${report.paths.repoPath} and no ${report.paths.globalPath ?? '~/.config/montflow/workspace.json'}.`,
              fix: '',
            },
          ]),
      ...report.issues.map((issue) => ({
        level: levelOf(issue.severity),
        path: issue.path,
        message: issue.message,
        fix: issue.fix ?? '',
      })),
    ],
    report.paths.repoPath,
  );

// ---------------------------------------------------------------------------
// roles resolve
// ---------------------------------------------------------------------------

export const RESOLVE_OUTPUT = defineOutput({
  role: { type: 'string', description: 'Role name.' },
  source: { type: 'string', description: 'set (mode.roles) or default (mf-mode defaults).' },
  current: { type: 'string', description: 'The harness this resolution runs from.' },
  seat: { type: 'number', description: 'Seat number, from 1.' },
  run: { type: 'string', description: 'native, dispatch, or dropped.' },
  harness: { type: 'string', description: 'Harness the seat runs on; empty when dropped.' },
  model: { type: 'string', description: 'Model; `default` for an unset role; empty when dropped.' },
  effort: { type: 'string', description: 'Reasoning effort, when set.' },
  skipped: { type: 'string', description: 'Candidates passed over, with why.' },
  next: { type: 'string', description: 'The one thing to do with this seat.' },
});

/** What a lead does with one seat. */
const nextOf = (resolution: Roles.Resolution, seat: Roles.ResolvedSeat): string => {
  if (seat.run === 'dropped') return 'skip this seat and say so';

  if (resolution.role === 'orchestrator') return 'mf mode workspace spawn launches it';

  if (resolution.role === 'senior-researcher') {
    return resolution.source === 'set'
      ? 'mf mode workspace spawn launches it'
      : 'set it with mf mode roles set senior-researcher --seat <spec> for workspace spawn; unset falls back to orchestrator';
  }

  if (seat.run === 'dispatch') {
    return `mf mode dispatch ${resolution.role} --seat ${seat.seat} --brief <file>`;
  }

  return seat.candidate === undefined
    ? `spawn with your subagent tool on the ${resolution.role} default in the mf-mode Subagents section`
    : 'spawn with your subagent tool on this model and effort';
};

const skippedOf = (seat: Roles.ResolvedSeat): string =>
  seat.skipped
    .map((entry) => `${Roles.formatCandidate(entry.candidate)} (${entry.reason})`)
    .join(', ');

export const resolveRows = (
  resolution: Roles.Resolution,
): ReadonlyArray<Row<typeof RESOLVE_OUTPUT>> =>
  resolution.seats.map((seat) => {
    const dropped = seat.run === 'dropped';

    return {
      role: resolution.role,
      source: resolution.source,
      current: resolution.current,
      seat: seat.seat,
      run: seat.run,
      harness: dropped ? '' : (seat.candidate?.harness ?? resolution.current),
      model: dropped ? '' : (seat.candidate?.model ?? 'default'),
      effort: seat.candidate?.effort ?? '',
      skipped: skippedOf(seat),
      next: nextOf(resolution, seat),
    };
  });

// ---------------------------------------------------------------------------
// dispatch
// ---------------------------------------------------------------------------

export const DISPATCH_OUTPUT = defineOutput({
  seat: { type: 'number', description: 'Seat number, from 1.' },
  harness: { type: 'string', description: 'Harness the seat runs on.' },
  model: { type: 'string', description: 'Model the seat runs.' },
  command: { type: 'string', description: 'The exact headless command (dry run only).' },
});

export const dispatchRow = (result: Engines.DispatchResult): Row<typeof DISPATCH_OUTPUT> => ({
  seat: result.seat.seat,
  harness: result.seat.candidate?.harness ?? '',
  model: result.seat.candidate?.model ?? '',
  command: result.command,
});

// ---------------------------------------------------------------------------
// report
// ---------------------------------------------------------------------------

export const REPORT_OUTPUT = defineOutput({
  html: { type: 'string', description: 'The HTML report.' },
  png: { type: 'string', description: 'The summary-card PNG; empty when images were skipped.' },
  pdf: { type: 'string', description: 'The full-page PDF; empty when images were skipped.' },
  images: { type: 'string', description: 'written or skipped.' },
  reason: { type: 'string', description: 'Why the images were skipped.' },
  events: { type: 'number', description: 'Trace events read.' },
  problems: { type: 'number', description: 'Unreadable or inconsistent trace lines.' },
  next: { type: 'string', description: 'The one thing to do with the files.' },
});

export const reportRow = (result: ReportEngines.ReportResult): Row<typeof REPORT_OUTPUT> => {
  const written = result.png !== undefined && result.pdf !== undefined;

  return {
    html: result.html,
    png: result.png ?? '',
    pdf: result.pdf ?? '',
    images: written ? 'written' : 'skipped',
    reason: written ? '' : (result.skipped ?? 'unknown'),
    events: result.events,
    problems: result.problems.length,
    next: written
      ? `reference ${result.png ?? ''} under ## Proof, then gh pr edit <number> --body-file <file> --attach ${result.png ?? ''}; keep the PDF local`
      : 'link the HTML in your reply; pass --browser to get the PNG and PDF',
  };
};

// ---------------------------------------------------------------------------
// pr check
// ---------------------------------------------------------------------------

export const PR_CHECK_OUTPUT = defineOutput({
  severity: { type: 'string', description: 'error (blocks publishing) or hint.' },
  rule: { type: 'string', description: 'The rule the body breaks.' },
  section: { type: 'string', description: 'The section it is about; empty for title or body.' },
  message: { type: 'string', description: 'What is wrong.' },
  fix: { type: 'string', description: 'One imperative sentence to act on.' },
});

export const prCheckRows = (report: Pr.Report): ReadonlyArray<Row<typeof PR_CHECK_OUTPUT>> =>
  report.findings.map((finding) => ({
    severity: finding.severity,
    rule: finding.rule,
    section: finding.section ?? '',
    message: finding.message,
    fix: finding.fix,
  }));

// ---------------------------------------------------------------------------
// research check
// ---------------------------------------------------------------------------

export const RESEARCH_CHECK_OUTPUT = defineOutput({
  level: {
    type: 'string',
    description: 'ok when the report is clean, or error for a finding.',
  },
  mode: {
    type: 'string',
    description: 'Research mode: light or deep.',
  },
  workspace: {
    type: 'string',
    description: 'Workspace name: scratchpad/<workspace>/ holds the report and ledgers.',
  },
  rule: {
    type: 'string',
    description: 'The rule the finding breaks; empty when clean.',
  },
  path: {
    type: 'string',
    description: 'The report path, or file:line where the finding is.',
  },
  message: {
    type: 'string',
    description: 'What is wrong, or what was checked.',
  },
  fix: {
    type: 'string',
    description: 'How to repair it; empty when clean.',
  },
  lines: {
    type: 'number',
    description: 'Non-blank lines in the report.',
  },
  limit: {
    type: 'number',
    description: 'Line cap for the mode.',
  },
});

export const researchCheckRows = (
  result: Research.CheckResult,
  options: { readonly mode: Research.Mode; readonly workspace: string },
): ReadonlyArray<Row<typeof RESEARCH_CHECK_OUTPUT>> => {
  const shared = {
    mode: options.mode,
    workspace: options.workspace,
    lines: result.lines,
    limit: result.limit,
  };

  if (result.findings.length === 0) {
    return [
      {
        ...shared,
        level: 'ok',
        rule: '',
        path: result.reportPath,
        message: `research report clean: ${result.lines}/${result.limit} lines, ${result.checked.length} ${result.checked.length === 1 ? 'file' : 'files'} checked`,
        fix: '',
      },
    ];
  }

  return result.findings.map((finding) => ({
    ...shared,
    level: 'error',
    rule: finding.rule,
    path: finding.path,
    message: finding.message,
    fix: finding.fix,
  }));
};

// ---------------------------------------------------------------------------
// workspace / issue resolve
// ---------------------------------------------------------------------------

export const SLOTS_OUTPUT = defineOutput({
  domain: { type: 'string', description: 'workspace or issue.' },
  provider: { type: 'string', description: 'Provider name.' },
  label: { type: 'string', description: 'Provider label.' },
  scope: { type: 'string', description: 'Where the config came from: global, repo, or merged.' },
  slot: { type: 'string', description: 'Provider slot, e.g. workspace.open.' },
  kind: { type: 'string', description: 'builtin or script.' },
  preset: { type: 'string', description: 'Built-in preset; empty for a script slot.' },
  script: { type: 'string', description: 'Script as configured; empty for a built-in slot.' },
  target: { type: 'string', description: 'The binary or script the slot runs.' },
  status: {
    type: 'string',
    description: 'ready, missing-binary, missing-script, or not-executable.',
  },
  detail: { type: 'string', description: 'Why the slot is not ready.' },
  source: { type: 'string', description: 'Config file the slot came from.', verbose: true },
});

const slotTarget = (slot: Workspace.ResolvedSlot): string =>
  slot.kind === 'builtin' ? slot.requiredBinary : (slot.resolvedPath ?? slot.script);

export const slotRows = (
  domain: 'workspace' | 'issue',
  resolution: WorkspaceEngines.WorkspaceDomainResolution | WorkspaceEngines.IssueDomainResolution,
): ReadonlyArray<Row<typeof SLOTS_OUTPUT>> =>
  resolution.slots.map((entry) => ({
    domain,
    provider: resolution.domain.name,
    label: resolution.domain.label,
    scope: resolution.scope,
    slot: entry.slot.slot,
    kind: entry.slot.kind,
    preset: entry.slot.kind === 'builtin' ? entry.slot.preset : '',
    script: entry.slot.kind === 'script' ? entry.slot.script : '',
    target: slotTarget(entry.slot),
    status: entry.status,
    detail: entry.detail ?? '',
    source: entry.slot.source,
  }));

// ---------------------------------------------------------------------------
// workspace open / spawn / close / bootstrap
// ---------------------------------------------------------------------------

export const ACTION_OUTPUT = defineOutput({
  slot: { type: 'string', description: 'Provider slot that ran.' },
  provider: { type: 'string', description: 'Provider name.' },
  label: { type: 'string', description: 'Provider label.' },
  harness: { type: 'string', description: 'Harness `agent.spawn` launched; empty otherwise.' },
  name: { type: 'string', description: 'Workspace name.' },
  cwd: { type: 'string', description: 'Worktree directory.' },
  branch: { type: 'string', description: 'Worktree branch.' },
  'worktree-created': { type: 'boolean', description: 'True when this run created the worktree.' },
  topology: { type: 'string', description: 'herdr-app topology: local or remote.' },
  'dry-run': { type: 'boolean', description: 'True when nothing ran.' },
  id: { type: 'string', description: 'Workspace or terminal id the provider returned.' },
  space: { type: 'string', description: 'Space id.' },
  command: { type: 'string', description: 'The provider command.' },
  output: { type: 'string', description: 'What the provider printed; empty on a dry run.' },
});

export const actionRow = (result: Workspace.WorkspaceActionResult): Row<typeof ACTION_OUTPUT> => ({
  slot: result.slot,
  provider: result.provider,
  label: result.providerLabel,
  harness: result.harness ?? '',
  name: result.name ?? '',
  cwd: result.cwd ?? '',
  branch: result.branch ?? '',
  'worktree-created': result.worktreeCreated === true,
  topology: result.topology ?? '',
  'dry-run': result.dryRun,
  id: result.id ?? '',
  space: result.space ?? '',
  command: result.command,
  output: result.dryRun ? '' : (result.output ?? ''),
});

export const BOOTSTRAP_OUTPUT = defineOutput({
  cwd: { type: 'string', description: 'Worktree the steps ran in.' },
  step: { type: 'number', description: 'Step number, from 1.' },
  name: { type: 'string', description: 'Step name.' },
  command: { type: 'string', description: 'The step command.' },
  'dry-run': { type: 'boolean', description: 'True when the step was planned, not run.' },
});

export const bootstrapRows = (
  result: WorkspaceEngines.WorkspaceBootstrapResult,
): ReadonlyArray<Row<typeof BOOTSTRAP_OUTPUT>> =>
  result.steps.map((step, index) => ({
    cwd: result.cwd,
    step: index + 1,
    name: step.name,
    command: step.command,
    'dry-run': step.dryRun,
  }));

// ---------------------------------------------------------------------------
// issue create / view
// ---------------------------------------------------------------------------

export const ISSUE_OUTPUT = defineOutput({
  provider: { type: 'string', description: 'Issue-tracker provider name.' },
  label: { type: 'string', description: 'Provider label.' },
  id: { type: 'string', description: 'Issue id; empty on a dry run.' },
  state: { type: 'string', description: 'Issue state.' },
  url: { type: 'string', description: 'Issue URL.' },
  title: { type: 'string', description: 'Issue title.' },
  labels: { type: 'string', description: 'Labels, comma-separated.' },
  assignees: { type: 'string', description: 'Assignees, comma-separated.' },
  'dry-run': { type: 'boolean', description: 'True when nothing ran.' },
  command: { type: 'string', description: 'The provider command.' },
  body: { type: 'string', description: 'Issue body.' },
  raw: { type: 'string', description: 'What the provider printed.', verbose: true },
});

export const issueRow = (result: WorkspaceEngines.IssueCommandResult): Row<typeof ISSUE_OUTPUT> => {
  const issue = result.dryRun ? undefined : result.issue;

  return {
    provider: issue?.provider ?? result.provider,
    label: issue?.providerLabel ?? result.providerLabel,
    id: issue?.id ?? '',
    state: issue?.state ?? '',
    url: issue?.url ?? '',
    title: issue?.title ?? '',
    labels: issue?.labels.join(',') ?? '',
    assignees: issue?.assignees.join(',') ?? '',
    'dry-run': issue === undefined,
    command: result.command,
    body: issue?.body ?? '',
    raw: issue?.raw ?? '',
  };
};
