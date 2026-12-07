import { Result, Schema } from 'effect';
import type * as Roles from '../roles/index.js';

/**
 * Backend-agnostic workspace and issue-tracker providers.
 *
 * Pure: no IO. Global personal defaults live at `~/.config/montflow/workspace.json`
 * (or `$XDG_CONFIG_HOME/montflow/workspace.json`, or `$MF_MODE_WORKSPACE_CONFIG`);
 * git-tracked repo config lives at `<root>/.agents/@montflow/mode/workspace.json`.
 * Repo fields merge over global defaults. Both files support `extends` pointing to
 * built-in presets or another config file path, custom script overrides for any
 * slot, and `worktree` (`shell` + `bootstrap`) setup commands.
 */

export const VERSION = 1;

export const REPO_STORE_DIR = ['.agents', '@montflow', 'mode'] as const;

export const GLOBAL_CONFIG_SUBDIR = ['montflow'] as const;

export const FILE = 'workspace.json';

export const GLOBAL_CONFIG_ENV = 'MF_MODE_WORKSPACE_CONFIG';

export const SETUP_SKILL = 'mf-mode-workspace-configuration-setup';

export const AUTHORING_SKILL = 'mf-mode-workspace-provider';

export const WORKSPACE_PRESETS = ['herdr-app', 'herdr-tui'] as const;

export type WorkspacePreset = (typeof WORKSPACE_PRESETS)[number];

export const ISSUE_PRESETS = ['github', 'linear'] as const;

export type IssuePreset = (typeof ISSUE_PRESETS)[number];

export const ALL_PRESETS = [...WORKSPACE_PRESETS, ...ISSUE_PRESETS] as const;

export type BuiltinPreset = (typeof ALL_PRESETS)[number];

export const DOMAINS = ['workspace', 'issue'] as const;

export type ProviderDomain = (typeof DOMAINS)[number];

export const WORKSPACE_SLOTS = ['workspace.open', 'agent.spawn', 'workspace.close'] as const;

export type WorkspaceSlotId = (typeof WORKSPACE_SLOTS)[number];

export const ISSUE_SLOTS = ['issue.create', 'issue.view'] as const;

export type IssueSlotId = (typeof ISSUE_SLOTS)[number];

export const ALL_SLOTS = [...WORKSPACE_SLOTS, ...ISSUE_SLOTS] as const;

export type SlotId = (typeof ALL_SLOTS)[number];

/**
 * Strict workspace/space name grammar owned by `mf-mode` at the CLI boundary:
 * - plain kebab-case slug: `this-is-my-new-worktree`
 * - issue-prefixed kebab-case slug: `52/this-is-a-name`
 */
export const WORKSPACE_NAME_PATTERN = /^(?:[0-9]+\/)?[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const WorkspaceName = Schema.String.check(Schema.isPattern(WORKSPACE_NAME_PATTERN)).pipe(
  Schema.brand('WorkspaceName'),
);

export type WorkspaceName = typeof WorkspaceName.Type;

export type ParsedWorkspaceName =
  | { readonly ok: true; readonly value: WorkspaceName }
  | { readonly ok: false; readonly reason: string };

/**
 * Validate a workspace name at the CLI boundary using Effect Schema.
 * Backend adapters receive the branded `WorkspaceName` and never re-validate it.
 * @param raw - raw `--name` argument from the CLI
 */
export const parseWorkspaceName = (raw: string): ParsedWorkspaceName => {
  const decoded = Schema.decodeUnknownResult(WorkspaceName)(raw);

  if (Result.isSuccess(decoded)) return { ok: true, value: decoded.success };

  return {
    ok: false,
    reason: `Invalid workspace name '${raw}'. Expected kebab-case slug (for example 'my-new-worktree') or issue-prefixed kebab-case slug (for example '52/my-new-worktree').`,
  };
};

export const WORKTREE_TYPES = [
  'feat',
  'fix',
  'hotfix',
  'refactor',
  'chore',
  'docs',
  'test',
  'perf',
] as const;

export type WorktreeType = (typeof WORKTREE_TYPES)[number];

export const WorktreeTypeSchema = Schema.Literals(WORKTREE_TYPES);

export const DEFAULT_WORKTREE_TYPE: WorktreeType = 'feat';

export const DEFAULT_WORKTREE_BASE = 'origin/main';

export type ParsedWorktreeType =
  | { readonly ok: true; readonly value: WorktreeType }
  | { readonly ok: false; readonly reason: string };

export const parseWorktreeType = (raw: string): ParsedWorktreeType => {
  const decoded = Schema.decodeUnknownResult(WorktreeTypeSchema)(raw);

  if (Result.isSuccess(decoded)) return { ok: true, value: decoded.success };

  return {
    ok: false,
    reason: `Invalid worktree type '${raw}'. Expected one of: ${WORKTREE_TYPES.join(', ')}.`,
  };
};

/** Flatten `<issue>/<slug>` to `<issue>-<slug>` so the leaf folder basename carries both. */
export const workspaceFolderSlug = (name: WorkspaceName): string => name.replace('/', '-');

/** Canonical git branch for a worktree: `<type>/<issue>-<slug>` or `<type>/<slug>`. */
export const workspaceBranch = (type: WorktreeType, name: WorkspaceName): string =>
  `${type}/${workspaceFolderSlug(name)}`;

export const GitLayout = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('bare'), repoRoot: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal('plain'),
    repoRoot: Schema.String,
    worktreesDir: Schema.String,
  }),
]).pipe(Schema.toTaggedUnion('kind'));

export type GitLayout = typeof GitLayout.Type;

/**
 * Canonical worktree directory inside the repo (never in `~/.herdr/worktrees`
 * or an external cache):
 * - Bare layout: `<repo>/<type>/<issue>-<slug>`
 * - Plain layout: `<repo>/<worktreesDir>/<type>/<issue>-<slug>`
 */
export const resolveWorktreePath = (
  layout: GitLayout,
  type: WorktreeType,
  name: WorkspaceName,
): string => {
  const slug = workspaceFolderSlug(name);
  const root = layout.repoRoot.replace(/\/+$/, '');

  return layout.kind === 'bare'
    ? `${root}/${type}/${slug}`
    : `${root}/${layout.worktreesDir}/${type}/${slug}`;
};

/** Generate a fresh Herdr space id (`sp` + 32 lowercase hex chars) so remote `hc` terminals open a dedicated new space. */
export const generateHerdrSpaceId = (): string => {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);

  return `sp${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
};

export const isWorkspacePreset = (value: string): value is WorkspacePreset =>
  WORKSPACE_PRESETS.some((preset) => preset === value);

export const isIssuePreset = (value: string): value is IssuePreset =>
  ISSUE_PRESETS.some((preset) => preset === value);

export const isBuiltinPreset = (value: string): value is BuiltinPreset =>
  ALL_PRESETS.some((preset) => preset === value);

// ---------------------------------------------------------------------------
// Config file schema
// ---------------------------------------------------------------------------

export const EnvMap = Schema.Record(Schema.String, Schema.String);

export type EnvMap = typeof EnvMap.Type;

export const SlotConfig = Schema.Struct({
  script: Schema.NonEmptyString,
  args: Schema.optional(Schema.Array(Schema.String)),
  env: Schema.optional(EnvMap),
});

export type SlotConfig = typeof SlotConfig.Type;

export const WorkspaceDomainConfig = Schema.Struct({
  preset: Schema.optional(Schema.NonEmptyString),
  name: Schema.optional(Schema.NonEmptyString),
  label: Schema.optional(Schema.NonEmptyString),
  open: Schema.optional(SlotConfig),
  spawn: Schema.optional(SlotConfig),
  close: Schema.optional(SlotConfig),
  env: Schema.optional(EnvMap),
});

export type WorkspaceDomainConfig = typeof WorkspaceDomainConfig.Type;

export const IssueDomainConfig = Schema.Struct({
  preset: Schema.optional(Schema.NonEmptyString),
  name: Schema.optional(Schema.NonEmptyString),
  label: Schema.optional(Schema.NonEmptyString),
  create: Schema.optional(SlotConfig),
  view: Schema.optional(SlotConfig),
  env: Schema.optional(EnvMap),
});

export type IssueDomainConfig = typeof IssueDomainConfig.Type;

export const CommandArgv = Schema.NonEmptyArray(Schema.NonEmptyString);

export type CommandArgv = typeof CommandArgv.Type;

export const BootstrapStepConfig = Schema.Union([
  CommandArgv,
  Schema.Struct({
    name: Schema.optional(Schema.NonEmptyString),
    cmd: CommandArgv,
  }),
]);

export type BootstrapStepConfig = typeof BootstrapStepConfig.Type;

export const WorktreeConfig = Schema.Struct({
  shell: Schema.optional(CommandArgv),
  bootstrap: Schema.optional(Schema.Array(BootstrapStepConfig)),
});

export type WorktreeConfig = typeof WorktreeConfig.Type;

export const ExtendsValue = Schema.Union([
  Schema.NonEmptyString,
  Schema.Array(Schema.NonEmptyString),
]);

export type ExtendsValue = typeof ExtendsValue.Type;

export const WorkspaceConfigFile = Schema.Struct({
  version: Schema.Literal(VERSION),
  extends: Schema.optional(ExtendsValue),
  workspace: Schema.optional(WorkspaceDomainConfig),
  issue: Schema.optional(IssueDomainConfig),
  worktree: Schema.optional(WorktreeConfig),
});

export type WorkspaceConfigFile = typeof WorkspaceConfigFile.Type;

export const FromJson = Schema.fromJsonString(WorkspaceConfigFile);

// ---------------------------------------------------------------------------
// Verification findings
// ---------------------------------------------------------------------------

export type Severity = 'error' | 'warning';

export interface Issue {
  readonly path: string;
  readonly message: string;
  readonly severity: Severity;
  readonly fix?: string | undefined;
}

export const errorIssue = (path: string, message: string, fix?: string): Issue => ({
  path,
  message,
  severity: 'error',
  fix,
});

export const warningIssue = (path: string, message: string, fix?: string): Issue => ({
  path,
  message,
  severity: 'warning',
  fix,
});

export const errorCount = (issues: ReadonlyArray<Issue>): number =>
  issues.filter((issue) => issue.severity === 'error').length;

/** `["workspace"]["open"]["script"]` as `workspace.open.script`. */
const pathOf = (schemaPath: string): string =>
  schemaPath
    .replaceAll(/\["([^"]*)"\]/g, '.$1')
    .replaceAll(/\[(\d+)\]/g, (_match, index: string) => `[${Number(index) + 1}]`)
    .replace(/^\./, '');

const schemaIssues = (message: string, sourceLabel: string): ReadonlyArray<Issue> => {
  const issues: Array<Issue> = [];
  const lines = message.split('\n');

  for (let index = 0; index < lines.length; index += 1) {
    const text = (lines[index] ?? '').trim();

    if (text.length === 0) continue;
    const next = (lines[index + 1] ?? '').trim();

    if (next.startsWith('at ')) {
      const fieldPath = pathOf(next.slice(3));
      issues.push(
        errorIssue(
          `${sourceLabel}:${fieldPath}`,
          `${text}.`,
          `Fix '${fieldPath}' in ${sourceLabel} and rerun \`mf mode workspace verify\`.`,
        ),
      );
      index += 1;
    } else {
      issues.push(
        errorIssue(
          sourceLabel,
          `${text}.`,
          `Check JSON syntax and required fields (version: 1) in ${sourceLabel}.`,
        ),
      );
    }
  }

  return issues;
};

export interface DecodedConfig {
  readonly file: WorkspaceConfigFile | undefined;
  readonly issues: ReadonlyArray<Issue>;
}

/**
 * Decode raw JSON text for one `workspace.json` file with strict schema checks
 * (unknown fields rejected, all issues reported).
 * @param raw - file text
 * @param sourceLabel - file path or scope label for findings
 */
export const decode = (raw: string, sourceLabel = FILE): DecodedConfig => {
  const result = Schema.decodeUnknownResult(FromJson)(raw, {
    onExcessProperty: 'error',
    errors: 'all',
  });

  if (Result.isFailure(result)) {
    return { file: undefined, issues: schemaIssues(result.failure.message, sourceLabel) };
  }

  const file = result.success;
  const issues: Array<Issue> = [];

  if (file.workspace?.preset !== undefined && !isWorkspacePreset(file.workspace.preset)) {
    issues.push(
      errorIssue(
        `${sourceLabel}:workspace.preset`,
        `Unknown workspace preset '${file.workspace.preset}'.`,
        `Use one of: ${WORKSPACE_PRESETS.join(', ')}.`,
      ),
    );
  }

  if (file.issue?.preset !== undefined && !isIssuePreset(file.issue.preset)) {
    issues.push(
      errorIssue(
        `${sourceLabel}:issue.preset`,
        `Unknown issue preset '${file.issue.preset}'.`,
        `Use one of: ${ISSUE_PRESETS.join(', ')}.`,
      ),
    );
  }

  return { file: errorCount(issues) === 0 ? file : undefined, issues };
};

const FromJsonPretty = Schema.fromJsonString(WorkspaceConfigFile, { space: 2 });

export const encode = (file: WorkspaceConfigFile): string =>
  `${Schema.encodeSync(FromJsonPretty)(file)}\n`;

const isString = Schema.is(Schema.String);

export const normalizeExtends = (value: ExtendsValue | undefined): ReadonlyArray<string> =>
  value === undefined ? [] : isString(value) ? [value] : value;

// ---------------------------------------------------------------------------
// `extends` target classification
// ---------------------------------------------------------------------------

export const ExtendsTarget = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('preset'), preset: Schema.Literals(ALL_PRESETS) }),
  Schema.Struct({ kind: Schema.Literal('file'), spec: Schema.String }),
  Schema.Struct({ kind: Schema.Literal('unknown-preset'), name: Schema.String }),
]).pipe(Schema.toTaggedUnion('kind'));

export type ExtendsTarget = typeof ExtendsTarget.Type;

/**
 * Classify one `extends` entry: path-like specs (`./`, `../`, `/`, `~/`, or
 * ending in `.json`) resolve as files; bare names resolve as built-in presets.
 * @param spec - one entry from `extends`
 */
export const classifyExtends = (spec: string): ExtendsTarget => {
  if (
    spec.startsWith('./') ||
    spec.startsWith('../') ||
    spec.startsWith('/') ||
    spec.startsWith('~/') ||
    spec.endsWith('.json')
  ) {
    return { kind: 'file', spec };
  }

  if (isBuiltinPreset(spec)) return { kind: 'preset', preset: spec };

  return { kind: 'unknown-preset', name: spec };
};

/**
 * True when a `script` value is a filesystem path rather than a bare command
 * name on `PATH`.
 * @param script - raw script value from config
 */
export const isPathScript = (script: string): boolean =>
  script.startsWith('~/') || script.includes('/');

// ---------------------------------------------------------------------------
// Resolved provider model & built-in preset registry
// ---------------------------------------------------------------------------

const EnvRecord = Schema.Record(Schema.String, Schema.String);

export const ResolvedSlot = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('builtin'),
    preset: Schema.Literals(ALL_PRESETS),
    slot: Schema.Literals(ALL_SLOTS),
    requiredBinary: Schema.String,
    env: EnvRecord,
    source: Schema.String,
  }),
  Schema.Struct({
    kind: Schema.Literal('script'),
    slot: Schema.Literals(ALL_SLOTS),
    script: Schema.String,
    /** Absolute path when path-based; undefined when bare command on PATH. */
    resolvedPath: Schema.UndefinedOr(Schema.String),
    args: Schema.Array(Schema.String),
    env: EnvRecord,
    source: Schema.String,
  }),
]).pipe(Schema.toTaggedUnion('kind'));

export type ResolvedSlot = typeof ResolvedSlot.Type;

export interface ResolvedWorkspaceDomain {
  readonly name: string;
  readonly label: string;
  readonly preset?: WorkspacePreset | undefined;
  readonly source: string;
  readonly env: Readonly<Record<string, string>>;
  readonly open?: ResolvedSlot | undefined;
  readonly spawn?: ResolvedSlot | undefined;
  readonly close?: ResolvedSlot | undefined;
}

export interface ResolvedIssueDomain {
  readonly name: string;
  readonly label: string;
  readonly preset?: IssuePreset | undefined;
  readonly source: string;
  readonly env: Readonly<Record<string, string>>;
  readonly create?: ResolvedSlot | undefined;
  readonly view?: ResolvedSlot | undefined;
}

export interface ResolvedBootstrapStep {
  readonly name: string;
  readonly cmd: ReadonlyArray<string>;
}

export interface ResolvedWorktreeConfig {
  readonly shell?: ReadonlyArray<string> | undefined;
  readonly bootstrap: ReadonlyArray<ResolvedBootstrapStep>;
  readonly source: string;
}

export interface ResolvedConfig {
  readonly workspace?: ResolvedWorkspaceDomain | undefined;
  readonly issue?: ResolvedIssueDomain | undefined;
  readonly worktree?: ResolvedWorktreeConfig | undefined;
}

export interface PresetDefinition {
  readonly preset: BuiltinPreset;
  readonly domain: ProviderDomain;
  readonly label: string;
  readonly binary: string;
  readonly installHint: string;
}

export const PRESET_REGISTRY = {
  'herdr-app': {
    preset: 'herdr-app',
    domain: 'workspace',
    label: 'Herdr App (herdr-core / hc)',
    binary: 'hc',
    installHint: 'Install herdr-core (`hc`) and ensure it is on PATH.',
  },
  'herdr-tui': {
    preset: 'herdr-tui',
    domain: 'workspace',
    label: 'Herdr TUI (herdr)',
    binary: 'herdr',
    installHint: 'Install `herdr` and ensure it is on PATH.',
  },
  github: {
    preset: 'github',
    domain: 'issue',
    label: 'GitHub Issues (gh)',
    binary: 'gh',
    installHint: 'Install GitHub CLI (`gh`) and run `gh auth login`.',
  },
  linear: {
    preset: 'linear',
    domain: 'issue',
    label: 'Linear (linear)',
    binary: 'linear',
    installHint: 'Install the Linear CLI (`linear`) and authenticate, or configure custom scripts.',
  },
} as const satisfies Record<BuiltinPreset, PresetDefinition>;

const builtinSlot = (preset: BuiltinPreset, slot: SlotId, source: string): ResolvedSlot => ({
  kind: 'builtin',
  preset,
  slot,
  requiredBinary: PRESET_REGISTRY[preset].binary,
  env: {},
  source,
});

/** Expand one built-in preset into a `ResolvedConfig` fragment. */
export const expandPreset = (preset: BuiltinPreset, source: string): ResolvedConfig => {
  const def = PRESET_REGISTRY[preset];

  if (def.domain === 'workspace' && isWorkspacePreset(preset)) {
    return {
      workspace: {
        name: preset,
        label: def.label,
        preset,
        source,
        env: {},
        open: builtinSlot(preset, 'workspace.open', source),
        spawn: builtinSlot(preset, 'agent.spawn', source),
        close: builtinSlot(preset, 'workspace.close', source),
      },
    };
  }

  if (def.domain === 'issue' && isIssuePreset(preset)) {
    return {
      issue: {
        name: preset,
        label: def.label,
        preset,
        source,
        env: {},
        create: builtinSlot(preset, 'issue.create', source),
        view: builtinSlot(preset, 'issue.view', source),
      },
    };
  }

  return {};
};

const mergeSlotEnv = (
  slot: ResolvedSlot | undefined,
  domainEnv: Readonly<Record<string, string>>,
): ResolvedSlot | undefined =>
  slot === undefined ? undefined : { ...slot, env: { ...domainEnv, ...slot.env } };

const mergeWorkspaceDomain = (
  base: ResolvedWorkspaceDomain | undefined,
  override: ResolvedWorkspaceDomain | undefined,
): ResolvedWorkspaceDomain | undefined => {
  if (base === undefined) return override;

  if (override === undefined) return base;
  const env = { ...base.env, ...override.env };
  const name = override.name === 'custom' && base.name !== 'custom' ? base.name : override.name;

  const label =
    override.label === 'Custom workspace' && base.label !== 'Custom workspace'
      ? base.label
      : override.label;

  return {
    name,
    label,
    preset: override.preset ?? base.preset,
    source: override.source,
    env,
    open: mergeSlotEnv(override.open ?? base.open, env),
    spawn: mergeSlotEnv(override.spawn ?? base.spawn, env),
    close: mergeSlotEnv(override.close ?? base.close, env),
  };
};

const mergeIssueDomain = (
  base: ResolvedIssueDomain | undefined,
  override: ResolvedIssueDomain | undefined,
): ResolvedIssueDomain | undefined => {
  if (base === undefined) return override;

  if (override === undefined) return base;
  const env = { ...base.env, ...override.env };
  const name = override.name === 'custom' && base.name !== 'custom' ? base.name : override.name;

  const label =
    override.label === 'Custom issue tracker' && base.label !== 'Custom issue tracker'
      ? base.label
      : override.label;

  return {
    name,
    label,
    preset: override.preset ?? base.preset,
    source: override.source,
    env,
    create: mergeSlotEnv(override.create ?? base.create, env),
    view: mergeSlotEnv(override.view ?? base.view, env),
  };
};

const mergeWorktreeConfig = (
  base: ResolvedWorktreeConfig | undefined,
  override: ResolvedWorktreeConfig | undefined,
): ResolvedWorktreeConfig | undefined => {
  if (base === undefined) return override;

  if (override === undefined) return base;

  return {
    shell: override.shell ?? base.shell,
    bootstrap: override.bootstrap.length > 0 ? override.bootstrap : base.bootstrap,
    source: override.source,
  };
};

/** Merge two resolved config layers (`override` wins over `base`). */
export const mergeConfig = (base: ResolvedConfig, override: ResolvedConfig): ResolvedConfig => ({
  workspace: mergeWorkspaceDomain(base.workspace, override.workspace),
  issue: mergeIssueDomain(base.issue, override.issue),
  worktree: mergeWorktreeConfig(base.worktree, override.worktree),
});

/**
 * Convert a decoded file's own `workspace` and `issue` blocks into a
 * `ResolvedConfig` fragment (resolving any domain-level `preset` first, then
 * applying custom scripts, names, labels, and env).
 * @param file - decoded file
 * @param source - file path or scope label
 * @param resolveScriptPath - turns a path-based script into an absolute path
 */
export const resolveOwnConfig = (
  file: WorkspaceConfigFile,
  source: string,
  resolveScriptPath: (script: string) => string | undefined,
): ResolvedConfig => {
  let result: ResolvedConfig = {};

  if (file.workspace !== undefined) {
    const ws = file.workspace;

    if (ws.preset !== undefined && isWorkspacePreset(ws.preset)) {
      result = mergeConfig(result, expandPreset(ws.preset, source));
    }

    const env = ws.env ?? {};

    const toSlot = (
      slot: WorkspaceSlotId,
      cfg: SlotConfig | undefined,
    ): ResolvedSlot | undefined =>
      cfg === undefined
        ? undefined
        : {
            kind: 'script',
            slot,
            script: cfg.script,
            resolvedPath: resolveScriptPath(cfg.script),
            args: cfg.args ?? [],
            env: { ...env, ...cfg.env },
            source,
          };

    const defaultName = ws.name ?? result.workspace?.name ?? 'custom';
    const defaultLabel = ws.label ?? ws.name ?? result.workspace?.label ?? 'Custom workspace';
    result = mergeConfig(result, {
      workspace: {
        name: defaultName,
        label: defaultLabel,
        preset: ws.preset !== undefined && isWorkspacePreset(ws.preset) ? ws.preset : undefined,
        source,
        env,
        open: toSlot('workspace.open', ws.open),
        spawn: toSlot('agent.spawn', ws.spawn),
        close: toSlot('workspace.close', ws.close),
      },
    });
  }

  if (file.issue !== undefined) {
    const issue = file.issue;

    if (issue.preset !== undefined && isIssuePreset(issue.preset)) {
      result = mergeConfig(result, expandPreset(issue.preset, source));
    }

    const env = issue.env ?? {};

    const toSlot = (slot: IssueSlotId, cfg: SlotConfig | undefined): ResolvedSlot | undefined =>
      cfg === undefined
        ? undefined
        : {
            kind: 'script',
            slot,
            script: cfg.script,
            resolvedPath: resolveScriptPath(cfg.script),
            args: cfg.args ?? [],
            env: { ...env, ...cfg.env },
            source,
          };

    const defaultName = issue.name ?? result.issue?.name ?? 'custom';
    const defaultLabel = issue.label ?? issue.name ?? result.issue?.label ?? 'Custom issue tracker';
    result = mergeConfig(result, {
      issue: {
        name: defaultName,
        label: defaultLabel,
        preset:
          issue.preset !== undefined && isIssuePreset(issue.preset) ? issue.preset : undefined,
        source,
        env,
        create: toSlot('issue.create', issue.create),
        view: toSlot('issue.view', issue.view),
      },
    });
  }

  if (file.worktree !== undefined) {
    const wt = file.worktree;
    const isCommandArgv = Schema.is(CommandArgv);

    const bootstrap: ReadonlyArray<ResolvedBootstrapStep> = (wt.bootstrap ?? []).map((step) =>
      isCommandArgv(step)
        ? { name: step.join(' '), cmd: step }
        : { name: step.name ?? step.cmd.join(' '), cmd: step.cmd },
    );

    result = mergeConfig(result, {
      worktree: {
        shell: wt.shell,
        bootstrap,
        source,
      },
    });
  }

  return result;
};

/** Build the command plan for one worktree bootstrap step (wrapping with `shell` when configured). */
export const bootstrapStepPlan = (
  step: ResolvedBootstrapStep,
  shell: ReadonlyArray<string> | undefined,
  cwd: string,
): CommandPlan => {
  const argv = shell !== undefined && shell.length > 0 ? [...shell, ...step.cmd] : [...step.cmd];
  const [binary = '', ...args] = argv;

  return { binary, args, cwd };
};

// ---------------------------------------------------------------------------
// Fail-loudly halt contract
// ---------------------------------------------------------------------------

export interface ConfigPaths {
  readonly globalPath: string | undefined;
  readonly repoPath: string;
}

/**
 * Explicit agent-readable halt message when neither config exists or a
 * required provider domain/slot is missing. No silent fallback or guessing.
 * @param target - missing domain or slot label
 * @param paths - global and repo config locations
 */
export const haltMessage = (
  target: ProviderDomain | SlotId | 'all',
  paths: ConfigPaths,
): string => {
  const globalDisplay = paths.globalPath ?? '~/.config/montflow/workspace.json';

  const subject =
    target === 'all'
      ? 'No workspace/issue provider configuration found'
      : `Missing required provider configuration for '${target}'`;

  return [
    `HALT: ${subject}.`,
    'Stop immediately and tell the user to set up the workspace configuration before continuing. Do not guess a backend or run terminal/tracker CLIs directly.',
    '',
    `Recommended next step: read the \`${SETUP_SKILL}\` skill to analyze this repository and walk the user through configuring:`,
    `  - Repo config (git-tracked, project-specific): ${paths.repoPath}`,
    `  - Global personal default (per developer): ${globalDisplay}`,
    '',
    'Available built-in presets:',
    `  - Workspace: ${WORKSPACE_PRESETS.join(', ')}`,
    `  - Issue tracker: ${ISSUE_PRESETS.join(', ')}`,
    '',
    'Minimal example:',
    '  { "version": 1, "extends": ["herdr-app", "github"] }',
    '',
    `For custom provider scripts, also see the \`${AUTHORING_SKILL}\` skill, then verify with \`mf mode workspace verify\`.`,
  ].join('\n');
};

// ---------------------------------------------------------------------------
// Command plans (pure data, executed by engines via Host)
// ---------------------------------------------------------------------------

export interface CommandPlan {
  readonly binary: string;
  readonly args: ReadonlyArray<string>;
  readonly cwd?: string | undefined;
  readonly env?: Readonly<Record<string, string>> | undefined;
  readonly stdin?: string | undefined;
}

const JsonStringLiteral = Schema.fromJsonString(Schema.String);

const JsonStringList = Schema.fromJsonString(Schema.Array(Schema.String));

const shellToken = (value: string): string =>
  /^[A-Za-z0-9_./:=,@+-]+$/.test(value) ? value : Schema.encodeSync(JsonStringLiteral)(value);

/** Format a command plan as a readable one-line shell command for `--dry-run`. */
export const describePlan = (plan: CommandPlan): string =>
  [plan.binary, ...plan.args].map(shellToken).join(' ');

export interface WorkspaceOpenRequest {
  readonly cwd: string;
  readonly name: WorkspaceName;
  readonly focus: boolean;
  readonly space?: string | undefined;
}

export interface WorkspaceSpawnRequest extends WorkspaceOpenRequest {
  readonly command?: string | undefined;
  readonly args: ReadonlyArray<string>;
  readonly prompt?: string | undefined;
}

export interface WorkspaceCloseRequest {
  readonly cwd?: string | undefined;
  readonly id?: string | undefined;
}

export interface IssueCreateRequest {
  readonly title: string;
  readonly body?: string | undefined;
  readonly labels: ReadonlyArray<string>;
  readonly assignees: ReadonlyArray<string>;
  readonly repo?: string | undefined;
  readonly team?: string | undefined;
}

export interface IssueViewRequest {
  readonly id: string;
  readonly repo?: string | undefined;
}

export interface IssueRecord {
  readonly provider: string;
  readonly providerLabel: string;
  readonly id: string;
  readonly title?: string | undefined;
  readonly state?: string | undefined;
  readonly url?: string | undefined;
  readonly body?: string | undefined;
  readonly labels: ReadonlyArray<string>;
  readonly assignees: ReadonlyArray<string>;
  readonly raw?: string | undefined;
}

export type HerdrAppTopology = 'local' | 'remote';

export interface WorkspaceActionResult {
  readonly slot: WorkspaceSlotId;
  readonly provider: string;
  readonly providerLabel: string;
  readonly command: string;
  readonly dryRun: boolean;
  readonly name?: string | undefined;
  readonly cwd?: string | undefined;
  readonly branch?: string | undefined;
  readonly worktreeCreated?: boolean | undefined;
  readonly topology?: HerdrAppTopology | undefined;
  /** The harness `agent.spawn` launched; absent for a raw `--command`. */
  readonly harness?: Roles.Harness | undefined;
  readonly id?: string | undefined;
  readonly space?: string | undefined;
  readonly output?: string | undefined;
}

// ---------------------------------------------------------------------------
// Built-in preset: herdr-app (`hc`)
// ---------------------------------------------------------------------------

const HcGetOutput = Schema.fromJsonString(
  Schema.Struct({
    address: Schema.optional(Schema.String),
    labels: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  }),
);

const HcListOutput = Schema.fromJsonString(
  Schema.Struct({
    terminals: Schema.Array(
      Schema.Struct({
        address: Schema.String,
        cwd: Schema.optional(Schema.String),
        state: Schema.optional(Schema.String),
      }),
    ),
  }),
);

/** Parse `labels["herdr.space"]` from `hc get <id> --json` output. */
export const parseHerdrSpace = (stdout: string): string | undefined => {
  const decoded = Schema.decodeUnknownResult(HcGetOutput)(stdout.trim());

  if (Result.isFailure(decoded)) return undefined;
  const space = decoded.success.labels?.['herdr.space'];

  return space !== undefined && space.length > 0 ? space : undefined;
};

/** Parse live terminal addresses matching `cwd` from `hc ls --json` output. */
export const parseHerdrTerminalsForCwd = (
  stdout: string,
  cwd: string,
  excludeId?: string,
): ReadonlyArray<string> => {
  const decoded = Schema.decodeUnknownResult(HcListOutput)(stdout.trim());

  if (Result.isFailure(decoded)) return [];
  const normalizedTarget = cwd.replace(/\/+$/, '');

  return decoded.success.terminals
    .filter((terminal) => {
      if (excludeId !== undefined && terminal.address === excludeId) return false;

      if (terminal.state !== undefined && terminal.state !== 'live') return false;
      const terminalCwd = (terminal.cwd ?? '').replace(/\/+$/, '');

      return terminalCwd === normalizedTarget;
    })
    .map((terminal) => terminal.address);
};

const HerdrAppDoOutput = Schema.fromJsonString(
  Schema.Struct({
    space: Schema.optional(Schema.String),
    id: Schema.optional(Schema.String),
    pane: Schema.optional(Schema.String),
    terminal: Schema.optional(Schema.String),
  }),
);

export interface HerdrAppCreated {
  readonly space?: string | undefined;
  readonly id?: string | undefined;
}

/** Parse JSON output from `herdr-app do space.new`. */
export const parseHerdrAppDoOutput = (stdout: string): HerdrAppCreated => {
  const decoded = Schema.decodeUnknownResult(HerdrAppDoOutput)(stdout.trim());

  if (Result.isFailure(decoded)) return {};

  return {
    space: decoded.success.space,
    id:
      decoded.success.space ??
      decoded.success.terminal ??
      decoded.success.pane ??
      decoded.success.id,
  };
};

/**
 * Local Herdr desktop app (`herdr-app.sock` present): creates a dedicated new
 * space directly via `herdr-app do space.new --name <name> --folder <cwd>`.
 */
export const herdrAppLocalOpenPlan = (
  request: WorkspaceOpenRequest,
  env: Readonly<Record<string, string>>,
): CommandPlan => {
  const machine = env['HERDR_MACHINE'];

  return {
    binary: 'herdr-app',
    args: [
      'do',
      'space.new',
      '--name',
      request.name,
      '--folder',
      request.cwd,
      ...(machine !== undefined && machine.length > 0 ? ['--machine', machine] : []),
      '--focus',
      request.focus ? 'true' : 'false',
    ],
    cwd: request.cwd,
    env,
  };
};

/**
 * Local Herdr desktop app (`herdr-app.sock` present): creates a dedicated new
 * space and launches the agent via `herdr-app do space.new --argv [...]`.
 */
export const herdrAppLocalSpawnPlan = (
  request: WorkspaceSpawnRequest,
  env: Readonly<Record<string, string>>,
): CommandPlan => {
  const machine = env['HERDR_MACHINE'];
  const argv = request.command !== undefined ? [request.command, ...request.args] : [];

  return {
    binary: 'herdr-app',
    args: [
      'do',
      'space.new',
      '--name',
      request.name,
      '--folder',
      request.cwd,
      ...(argv.length > 0 ? ['--argv', Schema.encodeSync(JsonStringList)(argv)] : []),
      ...(request.prompt !== undefined && request.prompt.length > 0
        ? ['--task', request.prompt]
        : []),
      ...(machine !== undefined && machine.length > 0 ? ['--machine', machine] : []),
      '--focus',
      request.focus ? 'true' : 'false',
    ],
    cwd: request.cwd,
    env,
  };
};

export const herdrAppLocalClosePlan = (
  spaceId: string,
  env: Readonly<Record<string, string>>,
): CommandPlan => ({
  binary: 'herdr-app',
  args: ['do', 'space.close', '--id', spaceId, '--confirmed', 'true'],
  env,
});

const hcLabelArgs = (space: string, name: WorkspaceName): ReadonlyArray<string> => [
  '--label',
  `herdr.space=${space}`,
  '--label',
  `workspace=${name}`,
];

/**
 * Remote SSH topology (`herdr-app.sock` absent; `hc` local): spawns a terminal
 * carrying a fresh `herdr.space=<space>` id so Herdr App adopts it into a
 * dedicated new space instead of a tab inside `main`.
 */
export const herdrAppRemoteOpenPlan = (
  request: WorkspaceOpenRequest,
  space: string,
  env: Readonly<Record<string, string>>,
): CommandPlan => ({
  binary: 'hc',
  args: [
    'run',
    '--bg',
    '--outlive-parent',
    '--no-parent',
    '--keep',
    '--cwd',
    request.cwd,
    ...hcLabelArgs(space, request.name),
  ],
  cwd: request.cwd,
  env,
});

export const herdrAppRemoteSpawnPlan = (
  request: WorkspaceSpawnRequest,
  space: string,
  env: Readonly<Record<string, string>>,
): CommandPlan => ({
  binary: 'hc',
  args: [
    'run',
    '--bg',
    '--outlive-parent',
    '--no-parent',
    '--keep',
    '--cwd',
    request.cwd,
    ...hcLabelArgs(space, request.name),
    ...(request.command !== undefined ? [request.command, ...request.args] : []),
    ...(request.prompt !== undefined && request.prompt.length > 0 ? [request.prompt] : []),
  ],
  cwd: request.cwd,
  env,
});

export const herdrAppClosePlan = (
  terminalId: string,
  env: Readonly<Record<string, string>>,
): CommandPlan => ({
  binary: 'hc',
  args: ['kill', terminalId],
  env,
});

// ---------------------------------------------------------------------------
// Built-in preset: herdr-tui (`herdr`)
// ---------------------------------------------------------------------------

export const herdrTuiOpenPlan = (
  request: WorkspaceOpenRequest,
  env: Readonly<Record<string, string>>,
): CommandPlan => ({
  binary: 'herdr',
  args: [
    'workspace',
    'create',
    '--cwd',
    request.cwd,
    '--label',
    request.name,
    request.focus ? '--focus' : '--no-focus',
  ],
  cwd: request.cwd,
  env,
});

export const herdrTuiPaneRunPlan = (
  paneId: string,
  command: string,
  args: ReadonlyArray<string>,
  prompt: string | undefined,
  env: Readonly<Record<string, string>>,
): CommandPlan => ({
  binary: 'herdr',
  args: [
    'pane',
    'run',
    paneId,
    command,
    ...args,
    ...(prompt !== undefined && prompt.length > 0 ? [prompt] : []),
  ],
  env,
});

export const herdrTuiClosePlan = (
  workspaceId: string,
  env: Readonly<Record<string, string>>,
): CommandPlan => ({
  binary: 'herdr',
  args: ['workspace', 'close', workspaceId],
  env,
});

const HerdrTuiCreateJson = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.optional(Schema.String),
    workspace_id: Schema.optional(Schema.String),
    workspaceId: Schema.optional(Schema.String),
    pane_id: Schema.optional(Schema.String),
    paneId: Schema.optional(Schema.String),
    active_pane_id: Schema.optional(Schema.String),
  }),
);

export interface HerdrTuiCreated {
  readonly workspaceId?: string | undefined;
  readonly paneId?: string | undefined;
}

export const parseHerdrTuiCreateOutput = (stdout: string): HerdrTuiCreated => {
  const trimmed = stdout.trim();
  const decoded = Schema.decodeUnknownResult(HerdrTuiCreateJson)(trimmed);

  if (Result.isSuccess(decoded)) {
    const data = decoded.success;

    return {
      workspaceId: data.workspace_id ?? data.workspaceId ?? data.id,
      paneId: data.pane_id ?? data.paneId ?? data.active_pane_id,
    };
  }

  const paneMatch = /pane[_-]?id[=:\s]+([A-Za-z0-9_-]+)/i.exec(trimmed);
  const wsMatch = /workspace[_-]?id[=:\s]+([A-Za-z0-9_-]+)/i.exec(trimmed);

  return {
    workspaceId: wsMatch?.[1],
    paneId: paneMatch?.[1],
  };
};

// ---------------------------------------------------------------------------
// Built-in preset: github (`gh`)
// ---------------------------------------------------------------------------

export const githubCreatePlan = (
  request: IssueCreateRequest,
  root: string,
  env: Readonly<Record<string, string>>,
): CommandPlan => ({
  binary: 'gh',
  args: [
    'issue',
    'create',
    '--title',
    request.title,
    '--body',
    request.body ?? '',
    ...request.labels.flatMap((label) => ['--label', label]),
    ...request.assignees.flatMap((assignee) => ['--assignee', assignee]),
    ...(request.repo !== undefined && request.repo.length > 0 ? ['--repo', request.repo] : []),
  ],
  cwd: root,
  env,
});

export const githubViewPlan = (
  request: IssueViewRequest,
  root: string,
  env: Readonly<Record<string, string>>,
): CommandPlan => ({
  binary: 'gh',
  args: [
    'issue',
    'view',
    request.id,
    '--json',
    'number,title,state,url,body,labels,assignees',
    ...(request.repo !== undefined && request.repo.length > 0 ? ['--repo', request.repo] : []),
  ],
  cwd: root,
  env,
});

const GithubIssueJson = Schema.fromJsonString(
  Schema.Struct({
    number: Schema.Number,
    title: Schema.String,
    state: Schema.String,
    url: Schema.String,
    body: Schema.optional(Schema.String),
    labels: Schema.optional(Schema.Array(Schema.Struct({ name: Schema.String }))),
    assignees: Schema.optional(Schema.Array(Schema.Struct({ login: Schema.String }))),
  }),
);

const URL_PATTERN = /https?:\/\/\S+/;

export const parseGithubCreatedIssue = (
  stdout: string,
  providerLabel: string,
  title: string,
): IssueRecord => {
  const url = URL_PATTERN.exec(stdout.trim())?.[0];
  const numberMatch = url !== undefined ? /\/issues\/(\d+)\b/.exec(url) : null;
  const id = numberMatch?.[1] !== undefined ? `#${numberMatch[1]}` : (url ?? stdout.trim());

  return {
    provider: 'github',
    providerLabel,
    id,
    title,
    state: 'OPEN',
    url,
    labels: [],
    assignees: [],
    raw: stdout.trim(),
  };
};

export const parseGithubViewedIssue = (
  stdout: string,
  providerLabel: string,
  fallbackId: string,
): IssueRecord => {
  const decoded = Schema.decodeUnknownResult(GithubIssueJson)(stdout.trim());

  if (Result.isFailure(decoded)) {
    return {
      provider: 'github',
      providerLabel,
      id: fallbackId,
      labels: [],
      assignees: [],
      raw: stdout.trim(),
    };
  }

  const issue = decoded.success;

  return {
    provider: 'github',
    providerLabel,
    id: `#${issue.number}`,
    title: issue.title,
    state: issue.state,
    url: issue.url,
    body: issue.body,
    labels: (issue.labels ?? []).map((entry) => entry.name),
    assignees: (issue.assignees ?? []).map((entry) => entry.login),
  };
};

// ---------------------------------------------------------------------------
// Built-in preset: linear (`linear`)
// ---------------------------------------------------------------------------

export const linearCreatePlan = (
  request: IssueCreateRequest,
  root: string,
  env: Readonly<Record<string, string>>,
): CommandPlan => {
  const team = request.team ?? env['LINEAR_TEAM'];

  return {
    binary: 'linear',
    args: [
      'issue',
      'create',
      '--title',
      request.title,
      ...(request.body !== undefined && request.body.length > 0
        ? ['--description', request.body]
        : []),
      ...(team !== undefined && team.length > 0 ? ['--team', team] : []),
      ...request.labels.flatMap((label) => ['--label', label]),
      ...(request.assignees[0] !== undefined ? ['--assignee', request.assignees[0]] : []),
      '--no-interactive',
    ],
    cwd: root,
    env,
  };
};

export const linearViewPlan = (
  request: IssueViewRequest,
  root: string,
  env: Readonly<Record<string, string>>,
): CommandPlan => ({
  binary: 'linear',
  args: ['issue', 'view', request.id, '--json'],
  cwd: root,
  env,
});

const LinearIssueJson = Schema.fromJsonString(
  Schema.Struct({
    identifier: Schema.optional(Schema.String),
    id: Schema.optional(Schema.String),
    title: Schema.optional(Schema.String),
    state: Schema.optional(Schema.Union([Schema.String, Schema.Struct({ name: Schema.String })])),
    url: Schema.optional(Schema.String),
    description: Schema.optional(Schema.String),
    labels: Schema.optional(
      Schema.Array(Schema.Union([Schema.String, Schema.Struct({ name: Schema.String })])),
    ),
    assignee: Schema.optional(
      Schema.Union([Schema.String, Schema.Struct({ name: Schema.String })]),
    ),
  }),
);

const LINEAR_ID_PATTERN = /\b([A-Z][A-Z0-9]+-\d+)\b/;

const linearName = (value: string | { readonly name: string } | undefined): string | undefined =>
  value === undefined ? undefined : isString(value) ? value : value.name;

export const parseLinearCreatedIssue = (
  stdout: string,
  providerLabel: string,
  title: string,
): IssueRecord => {
  const trimmed = stdout.trim();
  const decoded = Schema.decodeUnknownResult(LinearIssueJson)(trimmed);

  if (Result.isSuccess(decoded)) {
    const data = decoded.success;

    return {
      provider: 'linear',
      providerLabel,
      id: data.identifier ?? data.id ?? trimmed,
      title: data.title ?? title,
      state: linearName(data.state),
      url: data.url,
      body: data.description,
      labels: [],
      assignees: [],
    };
  }

  const url = URL_PATTERN.exec(trimmed)?.[0];
  const idMatch = LINEAR_ID_PATTERN.exec(trimmed);

  return {
    provider: 'linear',
    providerLabel,
    id: idMatch?.[1] ?? url ?? trimmed,
    title,
    url,
    labels: [],
    assignees: [],
    raw: trimmed,
  };
};

export const parseLinearViewedIssue = (
  stdout: string,
  providerLabel: string,
  fallbackId: string,
): IssueRecord => {
  const trimmed = stdout.trim();
  const decoded = Schema.decodeUnknownResult(LinearIssueJson)(trimmed);

  if (Result.isFailure(decoded)) {
    return {
      provider: 'linear',
      providerLabel,
      id: fallbackId,
      labels: [],
      assignees: [],
      raw: trimmed,
    };
  }

  const data = decoded.success;

  const labels = (data.labels ?? [])
    .map(linearName)
    .filter((entry): entry is string => entry !== undefined);

  const assignee = linearName(data.assignee);

  return {
    provider: 'linear',
    providerLabel,
    id: data.identifier ?? data.id ?? fallbackId,
    title: data.title,
    state: linearName(data.state),
    url: data.url,
    body: data.description,
    labels,
    assignees: assignee === undefined ? [] : [assignee],
  };
};

// ---------------------------------------------------------------------------
// Custom provider script contract (`MF_MODE_*` environment + optional JSON)
// ---------------------------------------------------------------------------

export interface ScriptExecutionContext {
  readonly domain: ProviderDomain;
  readonly providerName: string;
  readonly providerLabel: string;
  readonly root: string;
  readonly cwd?: string | undefined;
  readonly extraEnv: Readonly<Record<string, string>>;
  readonly extraArgs: ReadonlyArray<string>;
}

export const scriptSlotPlan = (
  slot: Extract<ResolvedSlot, { readonly kind: 'script' }>,
  context: ScriptExecutionContext,
): CommandPlan => ({
  binary: slot.resolvedPath ?? slot.script,
  args: [...slot.args, ...context.extraArgs],
  cwd: context.cwd ?? context.root,
  env: {
    ...slot.env,
    MF_MODE_SLOT: slot.slot,
    MF_MODE_DOMAIN: context.domain,
    MF_MODE_PROVIDER: context.providerName,
    MF_MODE_PROVIDER_LABEL: context.providerLabel,
    MF_MODE_ROOT: context.root,
    ...context.extraEnv,
  },
});

const CustomIssueJson = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.String,
    title: Schema.optional(Schema.String),
    state: Schema.optional(Schema.String),
    url: Schema.optional(Schema.String),
    body: Schema.optional(Schema.String),
    labels: Schema.optional(Schema.Array(Schema.String)),
    assignees: Schema.optional(Schema.Array(Schema.String)),
  }),
);

export const parseScriptIssueOutput = (
  stdout: string,
  provider: string,
  providerLabel: string,
  fallbackId: string,
  fallbackTitle?: string,
): IssueRecord => {
  const trimmed = stdout.trim();
  const decoded = Schema.decodeUnknownResult(CustomIssueJson)(trimmed);

  if (Result.isSuccess(decoded)) {
    const data = decoded.success;

    return {
      provider,
      providerLabel,
      id: data.id,
      title: data.title ?? fallbackTitle,
      state: data.state,
      url: data.url,
      body: data.body,
      labels: data.labels ?? [],
      assignees: data.assignees ?? [],
    };
  }

  const url = URL_PATTERN.exec(trimmed)?.[0];

  return {
    provider,
    providerLabel,
    id: fallbackId || url || trimmed,
    title: fallbackTitle,
    url,
    labels: [],
    assignees: [],
    raw: trimmed,
  };
};

const CustomWorkspaceJson = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.optional(Schema.String),
    space: Schema.optional(Schema.String),
    message: Schema.optional(Schema.String),
  }),
);

export interface ScriptWorkspaceOutput {
  readonly id?: string | undefined;
  readonly space?: string | undefined;
  readonly output: string;
}

export const parseScriptWorkspaceOutput = (stdout: string): ScriptWorkspaceOutput => {
  const trimmed = stdout.trim();
  const decoded = Schema.decodeUnknownResult(CustomWorkspaceJson)(trimmed);

  if (Result.isSuccess(decoded)) {
    return {
      id: decoded.success.id,
      space: decoded.success.space,
      output: decoded.success.message ?? trimmed,
    };
  }

  return { output: trimmed };
};
