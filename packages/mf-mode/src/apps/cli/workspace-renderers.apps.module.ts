import { Schema } from 'effect';
import type * as Workspace from '../../modules/workspace/index.js';
import type * as WorkspaceEngines from './workspace-engines.apps.module.js';

/**
 * Pure `data -> text` renderers for `mf-mode workspace` and `mf-mode issue`.
 * Follows the mf-mode agent-default key=value contract, plus `--human`, `--verbose`,
 * and `--json` where applicable.
 */

export interface RenderOptions {
  readonly human: boolean;
  readonly verbose: boolean;
  readonly json?: boolean | undefined;
}

export const AGENT: RenderOptions = { human: false, verbose: false };

const JsonStringLiteral = Schema.fromJsonString(Schema.String);

const token = (value: string): string =>
  /^[^\s"]+$/.test(value) ? value : Schema.encodeSync(JsonStringLiteral)(value);

const pad = (text: string, width: number): string => text.padEnd(width, ' ');

const table = (
  headers: ReadonlyArray<string>,
  rows: ReadonlyArray<ReadonlyArray<string>>,
): string => {
  const widths = headers.map((header, index) =>
    rows.reduce((width, row) => Math.max(width, (row[index] ?? '').length), header.length),
  );

  const line = (cells: ReadonlyArray<string>): string =>
    cells
      .map((cell, index) => pad(cell, widths[index] ?? 0))
      .join('  ')
      .trimEnd();

  return [
    line(headers),
    widths.map((width) => '-'.repeat(width)).join('  '),
    ...rows.map(line),
  ].join('\n');
};

const slotTarget = (slot: Workspace.ResolvedSlot): string =>
  slot.kind === 'builtin' ? slot.requiredBinary : (slot.resolvedPath ?? slot.script);

const renderCheckedSlotAgent = (entry: WorkspaceEngines.CheckedSlot, verbose: boolean): string => {
  const fields: Array<string> = [
    `slot=${entry.slot.slot}`,
    `kind=${entry.slot.kind}`,
    entry.slot.kind === 'builtin'
      ? `preset=${entry.slot.preset}`
      : `script=${token(entry.slot.script)}`,
    `target=${token(slotTarget(entry.slot))}`,
    `status=${entry.status}`,
  ];

  if (entry.detail !== undefined) fields.push(`detail=${token(entry.detail)}`);

  if (verbose) fields.push(`source=${token(entry.slot.source)}`);

  return fields.join(' ');
};

export const verify = (
  report: WorkspaceEngines.WorkspaceVerifyReport,
  options: RenderOptions = AGENT,
): string => {
  const lines: Array<string> = [];

  if (!report.configured) {
    const globalDisplay = report.paths.globalPath ?? '~/.config/montflow/workspace.json';
    lines.push(
      options.human
        ? `No workspace config at ${report.paths.repoPath} or ${globalDisplay}.`
        : `no-file repo=${token(report.paths.repoPath)} global=${token(globalDisplay)}`,
    );
  } else if (options.verbose) {
    lines.push(
      `scope=${report.scope} repo=${token(report.paths.repoPath)} global=${token(report.paths.globalPath ?? 'none')}`,
    );

    for (const entry of [...report.workspaceSlots, ...report.issueSlots]) {
      lines.push(renderCheckedSlotAgent(entry, true));
    }
  }

  for (const issue of report.issues) {
    const label =
      issue.severity === 'error' ? (options.human ? '✗' : 'error') : options.human ? '⚠' : 'warn';

    const fix = issue.fix === undefined ? '' : ` fix=${token(issue.fix)}`;
    lines.push(
      options.human
        ? `${label} [${issue.path}] ${issue.message}${issue.fix === undefined ? '' : ` (${issue.fix})`}`
        : `${label} [${issue.path}] ${issue.message}${fix}`,
    );
  }

  const warnings = report.issues.length - report.errorCount;
  lines.push(
    options.human
      ? `errors ${report.errorCount} · warnings ${warnings}`
      : `summary issues=${report.errorCount} warnings=${warnings}`,
  );

  return lines.join('\n');
};

export const resolveWorkspace = (
  resolution: WorkspaceEngines.WorkspaceDomainResolution,
  options: RenderOptions = AGENT,
): string => {
  if (options.human) {
    const headers = ['SLOT', 'KIND', 'TARGET', 'STATUS'];

    if (options.verbose) headers.push('SOURCE');

    const rows = resolution.slots.map((entry) => {
      const cells = [
        entry.slot.slot,
        entry.slot.kind === 'builtin' ? `preset:${entry.slot.preset}` : 'script',
        slotTarget(entry.slot),
        entry.status,
      ];

      if (options.verbose) cells.push(entry.slot.source);

      return cells;
    });

    return [
      `Workspace provider: ${resolution.domain.label} (${resolution.domain.name}, scope=${resolution.scope})`,
      table(headers, rows),
    ].join('\n');
  }

  const header = [
    'domain=workspace',
    `provider=${token(resolution.domain.name)}`,
    `label=${token(resolution.domain.label)}`,
    `scope=${resolution.scope}`,
  ].join(' ');

  return [
    header,
    ...resolution.slots.map((entry) => renderCheckedSlotAgent(entry, options.verbose)),
  ].join('\n');
};

export const resolveIssue = (
  resolution: WorkspaceEngines.IssueDomainResolution,
  options: RenderOptions = AGENT,
): string => {
  if (options.human) {
    const headers = ['SLOT', 'KIND', 'TARGET', 'STATUS'];

    if (options.verbose) headers.push('SOURCE');

    const rows = resolution.slots.map((entry) => {
      const cells = [
        entry.slot.slot,
        entry.slot.kind === 'builtin' ? `preset:${entry.slot.preset}` : 'script',
        slotTarget(entry.slot),
        entry.status,
      ];

      if (options.verbose) cells.push(entry.slot.source);

      return cells;
    });

    return [
      `Issue tracker: ${resolution.domain.label} (${resolution.domain.name}, scope=${resolution.scope})`,
      table(headers, rows),
    ].join('\n');
  }

  const header = [
    'domain=issue',
    `provider=${token(resolution.domain.name)}`,
    `label=${token(resolution.domain.label)}`,
    `scope=${resolution.scope}`,
  ].join(' ');

  return [
    header,
    ...resolution.slots.map((entry) => renderCheckedSlotAgent(entry, options.verbose)),
  ].join('\n');
};

export const workspaceBootstrap = (result: WorkspaceEngines.WorkspaceBootstrapResult): string => {
  if (result.steps.length === 0) {
    return `cwd=${token(result.cwd)} steps=0 status=noop`;
  }

  const header = [
    `cwd=${token(result.cwd)}`,
    `steps=${result.steps.length}`,
    ...(result.dryRun ? ['dry-run=true'] : ['status=ok']),
  ].join(' ');

  const lines = result.steps.map(
    (step, index) => `step=${index + 1} name=${token(step.name)} command=${token(step.command)}`,
  );

  return [header, ...lines].join('\n');
};

export const workspaceAction = (result: Workspace.WorkspaceActionResult): string => {
  const fields: Array<string> = [
    `slot=${result.slot}`,
    `provider=${token(result.provider)}`,
    `label=${token(result.providerLabel)}`,
    ...(result.harness !== undefined ? [`harness=${result.harness}`] : []),
    ...(result.name !== undefined ? [`name=${token(result.name)}`] : []),
    ...(result.cwd !== undefined ? [`cwd=${token(result.cwd)}`] : []),
    ...(result.branch !== undefined ? [`branch=${token(result.branch)}`] : []),
    ...(result.worktreeCreated === true ? ['worktree=created'] : []),
    ...(result.topology !== undefined ? [`topology=${result.topology}`] : []),
    ...(result.dryRun ? ['dry-run=true'] : []),
    ...(result.id !== undefined ? [`id=${token(result.id)}`] : []),
    ...(result.space !== undefined ? [`space=${token(result.space)}`] : []),
    `command=${token(result.command)}`,
  ];

  const header = fields.join(' ');

  if (result.output !== undefined && result.output.length > 0 && !result.dryRun) {
    return `${header}\n${result.output}`;
  }

  return header;
};

export const issueResult = (
  result: WorkspaceEngines.IssueCommandResult,
  options: RenderOptions = AGENT,
): string => {
  if (result.dryRun || result.issue === undefined) {
    return [
      `provider=${token(result.provider)}`,
      `label=${token(result.providerLabel)}`,
      'dry-run=true',
      `command=${token(result.command)}`,
    ].join(' ');
  }

  const issue = result.issue;

  if (options.json === true) {
    return Schema.encodeSync(Schema.fromJsonString(Schema.Unknown, { space: 2 }))(issue);
  }

  if (options.human) {
    const lines = [
      `${issue.id}${issue.title !== undefined ? `  ${issue.title}` : ''}`,
      `Provider: ${issue.providerLabel} (${issue.provider})`,
      ...(issue.state !== undefined ? [`State:    ${issue.state}`] : []),
      ...(issue.url !== undefined ? [`URL:      ${issue.url}`] : []),
      ...(issue.labels.length > 0 ? [`Labels:   ${issue.labels.join(', ')}`] : []),
      ...(issue.assignees.length > 0 ? [`Assignee: ${issue.assignees.join(', ')}`] : []),
      ...(issue.body !== undefined && issue.body.length > 0 ? ['', issue.body] : []),
    ];

    return lines.join('\n');
  }

  const fields: Array<string> = [
    `provider=${token(issue.provider)}`,
    `label=${token(issue.providerLabel)}`,
    `id=${token(issue.id)}`,
    ...(issue.state !== undefined ? [`state=${token(issue.state)}`] : []),
    ...(issue.url !== undefined ? [`url=${token(issue.url)}`] : []),
    ...(issue.title !== undefined ? [`title=${token(issue.title)}`] : []),
    ...(issue.labels.length > 0 ? [`labels=${token(issue.labels.join(','))}`] : []),
    ...(issue.assignees.length > 0 ? [`assignees=${token(issue.assignees.join(','))}`] : []),
  ];

  const header = fields.join(' ');

  if (issue.body !== undefined && issue.body.length > 0) {
    return `${header}\n\n${issue.body}`;
  }

  if (issue.raw !== undefined && issue.raw.length > 0 && issue.url === undefined) {
    return `${header}\n${issue.raw}`;
  }

  return header;
};
