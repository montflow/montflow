import { Effect, FileSystem, Layer, Option, Path, Schedule, Schema } from 'effect';
import * as Dispatch from '../../modules/dispatch/index.js';
import type * as Roles from '../../modules/roles/index.js';
import * as Workspace from '../../modules/workspace/index.js';
import { Host, RolesStore, WorkspaceStore } from '../../services/index.js';
import * as Engines from './engines.apps.module.js';

const JsonStringList = Schema.fromJsonString(Schema.Array(Schema.String));

/**
 * Headless engines for `mf mode workspace` and `mf mode issue`.
 *
 * Loads the global `workspace.json` and the repo's `mode.workspace` config,
 * merged, with `extends` resolution,
 * validates schemas, presets, and binary/script availability, enforces the
 * fail-loudly halt contract when unconfigured, and executes built-in presets or
 * custom provider scripts through `Host`.
 */

export const StoreLive = Layer.mergeAll(WorkspaceStore.Default, Engines.StoreLive);

export type Services =
  | WorkspaceStore.WorkspaceStore
  | RolesStore.RolesStore
  | Host.Host
  | FileSystem.FileSystem
  | Path.Path;

export type SourceScope = 'none' | 'global' | 'repo' | 'merged';

export interface LoadedWorkspaceConfig {
  readonly scope: SourceScope;
  readonly hasGlobal: boolean;
  readonly hasRepo: boolean;
  readonly paths: Workspace.ConfigPaths;
  readonly config: Workspace.ResolvedConfig;
  readonly issues: ReadonlyArray<Workspace.Issue>;
}

export type SlotStatus = 'ready' | 'missing-binary' | 'missing-script' | 'not-executable';

export interface CheckedSlot {
  readonly slot: Workspace.ResolvedSlot;
  readonly status: SlotStatus;
  readonly detail?: string | undefined;
}

export interface WorkspaceVerifyReport {
  readonly configured: boolean;
  readonly scope: SourceScope;
  readonly hasGlobal: boolean;
  readonly hasRepo: boolean;
  readonly paths: Workspace.ConfigPaths;
  readonly issues: ReadonlyArray<Workspace.Issue>;
  readonly errorCount: number;
  readonly workspaceSlots: ReadonlyArray<CheckedSlot>;
  readonly issueSlots: ReadonlyArray<CheckedSlot>;
  readonly config: Workspace.ResolvedConfig;
}

export interface WorkspaceDomainResolution {
  readonly scope: SourceScope;
  readonly paths: Workspace.ConfigPaths;
  readonly domain: Workspace.ResolvedWorkspaceDomain;
  readonly slots: ReadonlyArray<CheckedSlot>;
}

export interface IssueDomainResolution {
  readonly scope: SourceScope;
  readonly paths: Workspace.ConfigPaths;
  readonly domain: Workspace.ResolvedIssueDomain;
  readonly slots: ReadonlyArray<CheckedSlot>;
}

const firstLine = (text: string): string => text.trim().split('\n')[0] ?? '';

const definedEnv = (
  entries: ReadonlyArray<readonly [string, string | undefined]>,
): Workspace.EnvMap =>
  Object.fromEntries(
    entries.filter((entry): entry is readonly [string, string] => entry[1] !== undefined),
  );

const storeMessage = (error: WorkspaceStore.StoreError): string => error.message;

const loadFileRecursive = (
  filePath: string,
  stack: ReadonlyArray<string>,
  issues: Array<Workspace.Issue>,
): Effect.Effect<Workspace.ResolvedConfig, string, WorkspaceStore.WorkspaceStore | Host.Host> =>
  Effect.gen(function* () {
    const store = yield* WorkspaceStore.WorkspaceStore;

    if (stack.includes(filePath)) {
      issues.push(
        Workspace.errorIssue(
          `${filePath}:extends`,
          `Cycle detected in extends chain: ${[...stack, filePath].join(' -> ')}.`,
          `Remove the circular extends reference in ${filePath}.`,
        ),
      );

      return {};
    }

    const raw = yield* store.readFile(filePath).pipe(Effect.mapError(storeMessage));

    if (!raw.exists) {
      issues.push(
        Workspace.errorIssue(
          filePath,
          `Config file not found at ${filePath}.`,
          `Create ${filePath} or update the extends target.`,
        ),
      );

      return {};
    }

    const decoded = Workspace.decode(raw.raw, filePath);
    issues.push(...decoded.issues);

    if (decoded.file === undefined) return {};

    return yield* resolveDecoded(decoded.file, filePath, [...stack, filePath], issues);
  });

/**
 * Resolve a decoded config's `extends` chain, then merge its own blocks over it.
 * @param file - the decoded config
 * @param filePath - where it was read from; relative paths resolve against it
 * @param stack - the files already being resolved, for cycle detection
 * @param issues - collects every finding
 */
const resolveDecoded = (
  file: Workspace.RepoWorkspace,
  filePath: string,
  stack: ReadonlyArray<string>,
  issues: Array<Workspace.Issue>,
): Effect.Effect<Workspace.ResolvedConfig, string, WorkspaceStore.WorkspaceStore | Host.Host> =>
  Effect.gen(function* () {
    const store = yield* WorkspaceStore.WorkspaceStore;
    const host = yield* Host.Host;
    let merged: Workspace.ResolvedConfig = {};

    for (const spec of Workspace.normalizeExtends(file.extends)) {
      const target = Workspace.classifyExtends(spec);

      if (target.kind === 'preset') {
        merged = Workspace.mergeConfig(
          merged,
          Workspace.expandPreset(target.preset, `preset:${target.preset} (${filePath})`),
        );
      } else if (target.kind === 'unknown-preset') {
        issues.push(
          Workspace.errorIssue(
            `${filePath}:extends`,
            `Unknown preset '${target.name}'.`,
            `Use one of: ${Workspace.ALL_PRESETS.join(', ')}, or a config path such as ./base.json.`,
          ),
        );
      } else {
        const resolved = store.resolveRelative(target.spec, filePath, host.env);
        const found = yield* store.exists(resolved);

        if (!found) {
          issues.push(
            Workspace.errorIssue(
              `${filePath}:extends`,
              `Extended config '${target.spec}' not found at ${resolved}.`,
              `Create ${resolved} or fix the extends path in ${filePath}.`,
            ),
          );
          continue;
        }

        const parent = yield* loadFileRecursive(resolved, stack, issues);
        merged = Workspace.mergeConfig(merged, parent);
      }
    }

    const own = Workspace.resolveOwnConfig(file, filePath, (script) =>
      Workspace.isPathScript(script)
        ? store.resolveRelative(script, filePath, host.env)
        : undefined,
    );

    return Workspace.mergeConfig(merged, own);
  });

/**
 * Load the global `workspace.json` and the repo's `mode.workspace`, resolve
 * `extends` chains, and merge repo overrides over global defaults.
 * @param root - workspace root
 */
export const loadConfig = (
  root: string,
): Effect.Effect<LoadedWorkspaceConfig, string, WorkspaceStore.WorkspaceStore | Host.Host> =>
  Effect.gen(function* () {
    const store = yield* WorkspaceStore.WorkspaceStore;
    const host = yield* Host.Host;
    const globalPath = store.globalFileOf(host.env);
    const repoPath = store.repoFileOf(root);
    const paths: Workspace.ConfigPaths = { globalPath, repoPath };

    const hasGlobal = globalPath !== undefined ? yield* store.exists(globalPath) : false;
    const repo = yield* store.readRepo(root).pipe(Effect.mapError(storeMessage));
    const hasRepo = repo !== undefined;

    const issues: Array<Workspace.Issue> = [];
    let merged: Workspace.ResolvedConfig = {};

    if (hasGlobal && globalPath !== undefined) {
      merged = yield* loadFileRecursive(globalPath, [], issues);
    }

    if (repo !== undefined) {
      const invalid = Workspace.presetIssues(repo, `${repoPath}:mode.workspace.`);
      issues.push(...invalid);

      if (invalid.length === 0) {
        const repoConfig = yield* resolveDecoded(repo, repoPath, [repoPath], issues);
        merged = Workspace.mergeConfig(merged, repoConfig);
      }
    }

    const scope: SourceScope =
      hasGlobal && hasRepo ? 'merged' : hasRepo ? 'repo' : hasGlobal ? 'global' : 'none';

    return { scope, hasGlobal, hasRepo, paths, config: merged, issues };
  });

const checkSlot = (
  slot: Workspace.ResolvedSlot,
  issues: Array<Workspace.Issue>,
): Effect.Effect<CheckedSlot, never, WorkspaceStore.WorkspaceStore | Host.Host> =>
  Effect.gen(function* () {
    const host = yield* Host.Host;
    const store = yield* WorkspaceStore.WorkspaceStore;

    if (slot.kind === 'builtin') {
      if (slot.preset === 'herdr-app') {
        const socketPath = store.herdrAppSocketOf(host.env);
        const hasLocalSocket = socketPath !== undefined && (yield* store.exists(socketPath));

        const requiredBinaries =
          hasLocalSocket && slot.slot !== 'workspace.close'
            ? slot.slot === 'agent.spawn'
              ? ['herdr-app', 'hc']
              : ['herdr-app']
            : ['hc'];

        const requiredBinary = yield* Effect.findFirst(requiredBinaries, (binary) =>
          host.installed(binary).pipe(Effect.map((installed) => !installed)),
        );

        if (Option.isNone(requiredBinary)) return { slot, status: 'ready' };
        const binary = requiredBinary.value;

        const hint =
          binary === 'herdr-app'
            ? 'Install `herdr-app` on PATH (local herdr-app.sock detected) or check your PATH.'
            : Workspace.PRESET_REGISTRY[slot.preset].installHint;

        issues.push(
          Workspace.errorIssue(
            `${slot.slot}`,
            `Required binary '${binary}' for preset '${slot.preset}' was not found on PATH.`,
            hint,
          ),
        );

        return { slot, status: 'missing-binary', detail: `${binary} not on PATH` };
      }

      const ok = yield* host.installed(slot.requiredBinary);

      if (ok) return { slot, status: 'ready' };
      const hint = Workspace.PRESET_REGISTRY[slot.preset].installHint;
      issues.push(
        Workspace.errorIssue(
          `${slot.slot}`,
          `Required binary '${slot.requiredBinary}' for preset '${slot.preset}' was not found on PATH.`,
          hint,
        ),
      );

      return { slot, status: 'missing-binary', detail: `${slot.requiredBinary} not on PATH` };
    }

    if (slot.resolvedPath !== undefined) {
      const exists = yield* store.exists(slot.resolvedPath);

      if (!exists) {
        issues.push(
          Workspace.errorIssue(
            `${slot.slot}`,
            `Script '${slot.script}' not found at ${slot.resolvedPath}.`,
            `Create ${slot.resolvedPath} or update '${slot.slot}' in ${slot.source}.`,
          ),
        );

        return { slot, status: 'missing-script', detail: `${slot.resolvedPath} missing` };
      }

      const exec = yield* host.executable(slot.resolvedPath);

      if (!exec) {
        issues.push(
          Workspace.errorIssue(
            `${slot.slot}`,
            `Script '${slot.resolvedPath}' is not executable.`,
            `Run \`chmod +x ${slot.resolvedPath}\`.`,
          ),
        );

        return { slot, status: 'not-executable', detail: `${slot.resolvedPath} not executable` };
      }

      return { slot, status: 'ready' };
    }

    const ok = yield* host.installed(slot.script);

    if (!ok) {
      issues.push(
        Workspace.errorIssue(
          `${slot.slot}`,
          `Command '${slot.script}' was not found on PATH.`,
          `Install '${slot.script}' on PATH or point '${slot.slot}' at an executable script path.`,
        ),
      );

      return { slot, status: 'missing-binary', detail: `${slot.script} not on PATH` };
    }

    return { slot, status: 'ready' };
  });

const collectWorkspaceSlots = (
  domain: Workspace.ResolvedWorkspaceDomain | undefined,
): ReadonlyArray<Workspace.ResolvedSlot> =>
  domain === undefined
    ? []
    : [domain.open, domain.spawn, domain.close].filter(
        (slot): slot is Workspace.ResolvedSlot => slot !== undefined,
      );

const collectIssueSlots = (
  domain: Workspace.ResolvedIssueDomain | undefined,
): ReadonlyArray<Workspace.ResolvedSlot> =>
  domain === undefined
    ? []
    : [domain.create, domain.view].filter(
        (slot): slot is Workspace.ResolvedSlot => slot !== undefined,
      );

export interface VerifyOptions {
  /** When true (used by aggregate `mf mode verify`), unconfigured repos report no-file instead of halting. */
  readonly allowUnconfigured?: boolean | undefined;
}

/**
 * Validate workspace/issue provider configuration: schema, extends chains,
 * presets, and binary/script availability.
 * @param root - workspace root
 * @param options - verification options
 */
export const verify = (
  root: string,
  options: VerifyOptions = {},
): Effect.Effect<WorkspaceVerifyReport, string, WorkspaceStore.WorkspaceStore | Host.Host> =>
  Effect.gen(function* () {
    const loaded = yield* loadConfig(root);

    if (!loaded.hasGlobal && !loaded.hasRepo) {
      if (options.allowUnconfigured === true) {
        return {
          configured: false,
          scope: 'none',
          hasGlobal: false,
          hasRepo: false,
          paths: loaded.paths,
          issues: [],
          errorCount: 0,
          workspaceSlots: [],
          issueSlots: [],
          config: {},
        };
      }

      return yield* Effect.fail(Workspace.haltMessage('all', loaded.paths));
    }

    const issues: Array<Workspace.Issue> = [...loaded.issues];
    const workspaceSlots: Array<CheckedSlot> = [];
    const issueSlots: Array<CheckedSlot> = [];

    for (const slot of collectWorkspaceSlots(loaded.config.workspace)) {
      workspaceSlots.push(yield* checkSlot(slot, issues));
    }

    for (const slot of collectIssueSlots(loaded.config.issue)) {
      issueSlots.push(yield* checkSlot(slot, issues));
    }

    const wt = loaded.config.worktree;

    if (wt !== undefined) {
      const host = yield* Host.Host;

      if (wt.shell !== undefined && wt.shell.length > 0) {
        const shellBin = wt.shell[0] ?? '';

        if (shellBin.length > 0 && !(yield* host.installed(shellBin))) {
          issues.push(
            Workspace.errorIssue(
              'worktree.shell',
              `Shell wrapper binary '${shellBin}' was not found on PATH.`,
              `Install '${shellBin}' on PATH or update worktree.shell in ${wt.source}.`,
            ),
          );
        }
      } else {
        for (const [index, step] of wt.bootstrap.entries()) {
          const bin = step.cmd[0] ?? '';

          if (bin.length === 0) continue;

          if (!Workspace.isPathScript(bin) && !(yield* host.installed(bin))) {
            issues.push(
              Workspace.errorIssue(
                `worktree.bootstrap[${index + 1}]`,
                `Bootstrap binary '${bin}' for step '${step.name}' was not found on PATH.`,
                `Install '${bin}' on PATH or configure worktree.shell (for example ["nix", "develop", "--command"]) in ${wt.source}.`,
              ),
            );
          }
        }
      }
    }

    if (
      Workspace.errorCount(issues) === 0 &&
      loaded.config.workspace === undefined &&
      loaded.config.issue === undefined &&
      loaded.config.worktree === undefined
    ) {
      issues.push(
        Workspace.warningIssue(
          '$',
          'Config file exists but defines no workspace, issue, or worktree configuration.',
          `Run the \`${Workspace.SETUP_SKILL}\` skill or add "extends": ["herdr-app", "github"].`,
        ),
      );
    }

    return {
      configured: true,
      scope: loaded.scope,
      hasGlobal: loaded.hasGlobal,
      hasRepo: loaded.hasRepo,
      paths: loaded.paths,
      issues,
      errorCount: Workspace.errorCount(issues),
      workspaceSlots,
      issueSlots,
      config: loaded.config,
    };
  });

const loadValid = (
  root: string,
): Effect.Effect<LoadedWorkspaceConfig, string, WorkspaceStore.WorkspaceStore | Host.Host> =>
  Effect.gen(function* () {
    const loaded = yield* loadConfig(root);

    if (!loaded.hasGlobal && !loaded.hasRepo) {
      return yield* Effect.fail(Workspace.haltMessage('all', loaded.paths));
    }

    const errors = Workspace.errorCount(loaded.issues);

    if (errors > 0) {
      const detail = loaded.issues
        .filter((issue) => issue.severity === 'error')
        .map(
          (issue) =>
            `error [${issue.path}] ${issue.message}${issue.fix === undefined ? '' : ` Fix: ${issue.fix}`}`,
        )
        .join('\n');

      return yield* Effect.fail(
        `Workspace config has ${errors} error${errors === 1 ? '' : 's'}. Run \`mf mode workspace verify\` and fix:\n${detail}`,
      );
    }

    return loaded;
  });

/** Resolve the active workspace domain and verify its slot readiness. */
export const resolveWorkspace = (
  root: string,
): Effect.Effect<WorkspaceDomainResolution, string, WorkspaceStore.WorkspaceStore | Host.Host> =>
  Effect.gen(function* () {
    const loaded = yield* loadValid(root);
    const domain = loaded.config.workspace;

    if (domain === undefined) {
      return yield* Effect.fail(Workspace.haltMessage('workspace', loaded.paths));
    }

    const issues: Array<Workspace.Issue> = [];
    const slots: Array<CheckedSlot> = [];

    for (const slot of collectWorkspaceSlots(domain)) {
      slots.push(yield* checkSlot(slot, issues));
    }

    return { scope: loaded.scope, paths: loaded.paths, domain, slots };
  });

/** Resolve the active issue-tracker domain and verify its slot readiness. */
export const resolveIssue = (
  root: string,
): Effect.Effect<IssueDomainResolution, string, WorkspaceStore.WorkspaceStore | Host.Host> =>
  Effect.gen(function* () {
    const loaded = yield* loadValid(root);
    const domain = loaded.config.issue;

    if (domain === undefined) {
      return yield* Effect.fail(Workspace.haltMessage('issue', loaded.paths));
    }

    const issues: Array<Workspace.Issue> = [];
    const slots: Array<CheckedSlot> = [];

    for (const slot of collectIssueSlots(domain)) {
      slots.push(yield* checkSlot(slot, issues));
    }

    return { scope: loaded.scope, paths: loaded.paths, domain, slots };
  });

// ---------------------------------------------------------------------------
// Workspace actions: open / spawn / close
// ---------------------------------------------------------------------------

const executePlan = (
  plan: Workspace.CommandPlan,
  fallbackCwd: string,
): Effect.Effect<Host.Captured, string, Host.Host> =>
  Effect.gen(function* () {
    const host = yield* Host.Host;

    const result = yield* host.exec(plan.binary, plan.args, {
      cwd: plan.cwd ?? fallbackCwd,
      env: plan.env,
      stdin: plan.stdin,
    });

    if (result.code !== 0) {
      const detail = firstLine(result.stderr || result.stdout);

      return yield* Effect.fail(
        `Provider command failed (exit ${result.code}): ${Workspace.describePlan(plan)}${detail.length > 0 ? ` — ${detail}` : ''}`,
      );
    }

    return result;
  });

const detectHerdrAppTopology = (): Effect.Effect<
  Workspace.HerdrAppTopology,
  string,
  WorkspaceStore.WorkspaceStore | Host.Host
> =>
  Effect.gen(function* () {
    const store = yield* WorkspaceStore.WorkspaceStore;
    const host = yield* Host.Host;
    const socketPath = store.herdrAppSocketOf(host.env);

    if (socketPath === undefined) return 'remote';
    const hasSocket = yield* store.exists(socketPath);

    if (!hasSocket) return 'remote';
    const hasBinary = yield* host.installed('herdr-app');

    if (!hasBinary) {
      return yield* Effect.fail(
        `Local Herdr desktop socket found at '${socketPath}', but 'herdr-app' was not found on PATH.`,
      );
    }

    return 'local';
  });

const resolveRemoteHerdrSpace = (explicitSpace: string | undefined): string =>
  explicitSpace !== undefined && explicitSpace.trim().length > 0
    ? explicitSpace.trim()
    : Workspace.generateHerdrSpaceId();

interface ResolvedWorktreeTarget {
  readonly cwd: string;
  readonly branch?: string | undefined;
  readonly created: boolean;
  readonly worktreeCommand?: string | undefined;
}

const detectGitLayout = (
  root: string,
): Effect.Effect<
  Workspace.GitLayout,
  string,
  Host.Host | WorkspaceStore.WorkspaceStore | Path.Path
> =>
  Effect.gen(function* () {
    const host = yield* Host.Host;
    const store = yield* WorkspaceStore.WorkspaceStore;
    const path = yield* Path.Path;
    const common = yield* host.exec('git', ['rev-parse', '--git-common-dir'], { cwd: root });

    if (common.code !== 0) {
      const detail = firstLine(common.stderr || common.stdout);

      return yield* Effect.fail(
        `Cannot detect git repository from '${root}': ${detail || `git exited ${common.code}`}. Pass --cwd <path> explicitly or run inside a git repository.`,
      );
    }

    const commonDir = path.resolve(root, common.stdout.trim());

    if (path.basename(commonDir) === '.bare') {
      return { kind: 'bare', repoRoot: path.dirname(commonDir) };
    }

    const top = yield* host.exec('git', ['rev-parse', '--show-toplevel'], { cwd: root });

    const repoRoot =
      top.code === 0 ? path.resolve(root, top.stdout.trim()) : path.dirname(commonDir);

    const hasHidden = yield* store.exists(path.join(repoRoot, '.worktrees'));
    const hasPlain = yield* store.exists(path.join(repoRoot, 'worktrees'));
    const worktreesDir = hasHidden ? '.worktrees' : hasPlain ? 'worktrees' : '.worktrees';

    return { kind: 'plain', repoRoot, worktreesDir };
  });

const ensureWorktreeTarget = (
  root: string,
  name: Workspace.WorkspaceName,
  options: {
    readonly cwd?: string | undefined;
    readonly type?: string | undefined;
    readonly base?: string | undefined;
    readonly dryRun: boolean;
  },
): Effect.Effect<ResolvedWorktreeTarget, string, Services> =>
  Effect.gen(function* () {
    const path = yield* Path.Path;

    if (options.cwd !== undefined) {
      return { cwd: path.resolve(root, options.cwd), created: false };
    }

    const rawType = options.type ?? Workspace.DEFAULT_WORKTREE_TYPE;
    const parsedType = Workspace.parseWorktreeType(rawType);

    if (!parsedType.ok) return yield* Effect.fail(parsedType.reason);
    const type = parsedType.value;
    const base = options.base ?? Workspace.DEFAULT_WORKTREE_BASE;

    const host = yield* Host.Host;
    const store = yield* WorkspaceStore.WorkspaceStore;
    const fs = yield* FileSystem.FileSystem;
    const layout = yield* detectGitLayout(root);
    const cwd = Workspace.resolveWorktreePath(layout, type, name);
    const branch = Workspace.workspaceBranch(type, name);

    if (yield* store.exists(cwd)) {
      return { cwd, branch, created: false };
    }

    if (layout.kind === 'plain') {
      const ignored = yield* host.exec('git', ['check-ignore', '-q', layout.worktreesDir], {
        cwd: layout.repoRoot,
      });

      if (ignored.code !== 0) {
        return yield* Effect.fail(
          `Worktree directory '${layout.worktreesDir}' is not git-ignored in ${layout.repoRoot}. Add '${layout.worktreesDir}/' to .gitignore before creating worktrees.`,
        );
      }
    }

    const existsBranch = yield* host.exec(
      'git',
      ['show-ref', '--verify', '--quiet', `refs/heads/${branch}`],
      { cwd: root },
    );

    const addArgs =
      existsBranch.code === 0
        ? ['worktree', 'add', cwd, branch]
        : ['worktree', 'add', cwd, '-b', branch, base];

    const worktreeCommand = Workspace.describePlan({ binary: 'git', args: addArgs });

    if (options.dryRun) {
      return { cwd, branch, created: false, worktreeCommand };
    }

    if (base.startsWith('origin/')) {
      yield* host.exec('git', ['fetch', 'origin'], { cwd: root });
    }

    yield* fs
      .makeDirectory(path.dirname(cwd), { recursive: true })
      .pipe(Effect.mapError((err) => `Cannot create '${path.dirname(cwd)}': ${err.message}`));

    const added = yield* host.exec('git', addArgs, { cwd: root });

    if (added.code !== 0) {
      const detail = firstLine(added.stderr || added.stdout);

      return yield* Effect.fail(
        `Failed to create worktree at '${cwd}': ${detail || `git worktree add exited ${added.code}`}`,
      );
    }

    return { cwd, branch, created: true, worktreeCommand };
  });

export interface BootstrapStepResult {
  readonly name: string;
  readonly command: string;
  readonly dryRun: boolean;
}

export interface WorkspaceBootstrapResult {
  readonly cwd: string;
  readonly dryRun: boolean;
  readonly steps: ReadonlyArray<BootstrapStepResult>;
}

const runBootstrapSteps = (
  worktree: Workspace.ResolvedWorktreeConfig | undefined,
  cwd: string,
  dryRun: boolean,
): Effect.Effect<ReadonlyArray<BootstrapStepResult>, string, Host.Host> =>
  Effect.gen(function* () {
    if (worktree === undefined || worktree.bootstrap.length === 0) return [];
    const results: Array<BootstrapStepResult> = [];

    for (const step of worktree.bootstrap) {
      const plan = Workspace.bootstrapStepPlan(step, worktree.shell, cwd);
      const command = Workspace.describePlan(plan);

      if (!dryRun) {
        const host = yield* Host.Host;
        const done = yield* host.exec(plan.binary, plan.args, { cwd, timeoutMs: 300_000 });

        if (done.code !== 0) {
          const detail = firstLine(done.stderr || done.stdout);

          return yield* Effect.fail(
            `Worktree bootstrap step '${step.name}' failed (exit ${done.code}): ${command}${detail.length > 0 ? ` — ${detail}` : ''}`,
          );
        }
      }

      results.push({ name: step.name, command, dryRun });
    }

    return results;
  });

export interface WorkspaceBootstrapOptions {
  readonly cwd?: string | undefined;
  readonly dryRun: boolean;
}

const runSnatch = (cwd: string, dryRun: boolean): Effect.Effect<void, string, Host.Host> =>
  Effect.gen(function* () {
    if (dryRun) return;

    const host = yield* Host.Host;

    const done = yield* host.exec('bun', ['run', 'mf', 'worktree', 'snatch'], {
      cwd,
      timeoutMs: 300_000,
    });

    if (done.code !== 0) {
      const detail = firstLine(done.stderr || done.stdout);

      return yield* Effect.fail(
        `mf worktree snatch failed (exit ${done.code}) in ${cwd}${detail.length > 0 ? ` — ${detail}` : ''}`,
      );
    }
  });

/** Run configured `worktree.bootstrap` steps inside a worktree directory. */
export const workspaceBootstrap = (
  root: string,
  options: WorkspaceBootstrapOptions,
): Effect.Effect<WorkspaceBootstrapResult, string, Services> =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const loaded = yield* loadValid(root);
    const cwd = options.cwd === undefined ? root : path.resolve(root, options.cwd);
    const steps = yield* runBootstrapSteps(loaded.config.worktree, cwd, options.dryRun);

    return { cwd, dryRun: options.dryRun, steps };
  });

export interface WorkspaceOpenOptions {
  readonly cwd?: string | undefined;
  readonly name: string;
  readonly type?: string | undefined;
  readonly base?: string | undefined;
  readonly focus: boolean;
  readonly space?: string | undefined;
  readonly noBootstrap?: boolean | undefined;
  readonly dryRun: boolean;
}

export const workspaceOpen = (
  root: string,
  options: WorkspaceOpenOptions,
): Effect.Effect<Workspace.WorkspaceActionResult, string, Services> =>
  Effect.gen(function* () {
    const validatedName = Workspace.parseWorkspaceName(options.name);

    if (!validatedName.ok) return yield* Effect.fail(validatedName.reason);
    const name = validatedName.value;

    const loaded = yield* loadValid(root);
    const domain = loaded.config.workspace;

    if (domain === undefined) {
      return yield* Effect.fail(Workspace.haltMessage('workspace', loaded.paths));
    }

    const slot = domain.open;

    if (slot === undefined) {
      return yield* Effect.fail(Workspace.haltMessage('workspace.open', loaded.paths));
    }

    const target = yield* ensureWorktreeTarget(root, name, options);
    const cwd = target.cwd;

    const shouldBootstrap =
      options.noBootstrap !== true &&
      (target.created || (options.dryRun && target.worktreeCommand !== undefined));

    const bootstrapSteps = shouldBootstrap
      ? yield* runBootstrapSteps(loaded.config.worktree, cwd, options.dryRun)
      : [];

    if (target.created) yield* runSnatch(cwd, options.dryRun);

    const prefixCommand = (cmd: string): string => {
      if (!options.dryRun) return cmd;
      const parts: Array<string> = [];

      if (target.worktreeCommand !== undefined) parts.push(target.worktreeCommand);

      for (const step of bootstrapSteps) parts.push(step.command);
      parts.push(cmd);

      return parts.join(' && ');
    };

    const request: Workspace.WorkspaceOpenRequest = {
      cwd,
      name,
      focus: options.focus,
      space: options.space,
    };

    if (slot.kind === 'script') {
      const plan = Workspace.scriptSlotPlan(slot, {
        domain: 'workspace',
        providerName: domain.name,
        providerLabel: domain.label,
        root,
        cwd,
        extraEnv: definedEnv([
          ['MF_MODE_CWD', cwd],
          ['MF_MODE_FOCUS', options.focus ? '1' : '0'],
          ['MF_MODE_NAME', name],
          ['MF_MODE_LABEL', name],
          ['MF_MODE_FOLDER_SLUG', Workspace.workspaceFolderSlug(name)],
          ['MF_MODE_BRANCH', target.branch],
          ['MF_MODE_SPACE', options.space],
        ]),
        extraArgs: [],
      });

      const command = prefixCommand(Workspace.describePlan(plan));

      if (options.dryRun) {
        return {
          slot: 'workspace.open',
          provider: domain.name,
          providerLabel: domain.label,
          name,
          cwd,
          branch: target.branch,
          worktreeCreated: target.created,
          command,
          dryRun: true,
        };
      }

      const res = yield* executePlan(plan, cwd);
      const parsed = Workspace.parseScriptWorkspaceOutput(res.stdout);

      return {
        slot: 'workspace.open',
        provider: domain.name,
        providerLabel: domain.label,
        name,
        cwd,
        branch: target.branch,
        worktreeCreated: target.created,
        command,
        dryRun: false,
        id: parsed.id,
        space: parsed.space,
        output: parsed.output,
      };
    }

    if (slot.preset === 'herdr-app') {
      const topology = yield* detectHerdrAppTopology();

      if (topology === 'local') {
        const plan = Workspace.herdrAppLocalOpenPlan(request, slot.env);
        const command = prefixCommand(Workspace.describePlan(plan));

        if (options.dryRun) {
          return {
            slot: 'workspace.open',
            provider: domain.name,
            providerLabel: domain.label,
            name,
            cwd,
            branch: target.branch,
            worktreeCreated: target.created,
            topology,
            command,
            dryRun: true,
          };
        }

        const res = yield* executePlan(plan, cwd);
        const created = Workspace.parseHerdrAppDoOutput(res.stdout);

        return {
          slot: 'workspace.open',
          provider: domain.name,
          providerLabel: domain.label,
          name,
          cwd,
          branch: target.branch,
          worktreeCreated: target.created,
          topology,
          command,
          dryRun: false,
          id: created.id,
          space: created.space,
          output: res.stdout.trim(),
        };
      }

      const space = resolveRemoteHerdrSpace(options.space);
      const plan = Workspace.herdrAppRemoteOpenPlan(request, space, slot.env);
      const command = prefixCommand(Workspace.describePlan(plan));

      if (options.dryRun) {
        return {
          slot: 'workspace.open',
          provider: domain.name,
          providerLabel: domain.label,
          name,
          cwd,
          branch: target.branch,
          worktreeCreated: target.created,
          topology,
          command,
          dryRun: true,
          space,
        };
      }

      const res = yield* executePlan(plan, cwd);

      return {
        slot: 'workspace.open',
        provider: domain.name,
        providerLabel: domain.label,
        name,
        cwd,
        branch: target.branch,
        worktreeCreated: target.created,
        topology,
        command,
        dryRun: false,
        space,
        output: res.stdout.trim(),
      };
    }

    const plan = Workspace.herdrTuiOpenPlan(request, slot.env);
    const command = prefixCommand(Workspace.describePlan(plan));

    if (options.dryRun) {
      return {
        slot: 'workspace.open',
        provider: domain.name,
        providerLabel: domain.label,
        name,
        cwd,
        branch: target.branch,
        worktreeCreated: target.created,
        command,
        dryRun: true,
      };
    }

    const res = yield* executePlan(plan, cwd);
    const parsed = Workspace.parseHerdrTuiCreateOutput(res.stdout);

    return {
      slot: 'workspace.open',
      provider: domain.name,
      providerLabel: domain.label,
      name,
      cwd,
      branch: target.branch,
      worktreeCreated: target.created,
      command,
      dryRun: false,
      id: parsed.workspaceId,
      output: res.stdout.trim(),
    };
  });

export interface WorkspaceSpawnOptions extends WorkspaceOpenOptions {
  /** Raw command to launch instead of the senior-researcher or orchestrator harness. */
  readonly command?: string | undefined;
  /** Arguments for `command`; refused without it. */
  readonly args: ReadonlyArray<string>;
  readonly prompt?: string | undefined;
  /** The harness the caller runs in, when it cannot be detected. */
  readonly harness?: string | undefined;
}

/** What spawn launches: the launch role's argv with the prompt inside, or the raw `--command`. */
interface Launch {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  /** Appended by the provider; undefined when the prompt already sits in `args`. */
  readonly prompt: string | undefined;
  readonly harness: Roles.Harness | undefined;
}

const wrapWithShell = (launch: Launch, shell: ReadonlyArray<string> | undefined): Launch => {
  if (shell === undefined || shell.length === 0 || launch.command.trim().length === 0)
    return launch;
  const [binary, ...shellArgs] = shell;

  if (binary === undefined) return launch;

  return {
    ...launch,
    command: binary,
    args: [...shellArgs, launch.command, ...launch.args],
  };
};

const launchBuilderOf = (
  root: string,
  options: WorkspaceSpawnOptions,
): Effect.Effect<
  (cwd: string, shell: ReadonlyArray<string> | undefined) => Launch,
  string,
  Services
> =>
  Effect.gen(function* () {
    if (options.command !== undefined) {
      const base: Launch = {
        command: options.command,
        args: options.args,
        prompt: options.prompt,
        harness: undefined,
      };

      return (_cwd, shell) => wrapWithShell(base, shell);
    }

    if (options.args.length > 0) {
      return yield* Effect.fail(
        "--arg applies only with --command. Drop it: spawn launches the senior-researcher role's harness when set, else the orchestrator harness, with its own flags.",
      );
    }

    const target = yield* Engines.launcher(root, options.harness);

    return (cwd, shell) => {
      const [command, ...args] = Dispatch.launch(target, options.prompt, { cwd });

      return wrapWithShell({ command, args, prompt: undefined, harness: target.harness }, shell);
    };
  });

export const workspaceSpawn = (
  root: string,
  options: WorkspaceSpawnOptions,
): Effect.Effect<Workspace.WorkspaceActionResult, string, Services> =>
  Effect.gen(function* () {
    const validatedName = Workspace.parseWorkspaceName(options.name);

    if (!validatedName.ok) return yield* Effect.fail(validatedName.reason);
    const name = validatedName.value;

    const loaded = yield* loadValid(root);
    const domain = loaded.config.workspace;

    if (domain === undefined) {
      return yield* Effect.fail(Workspace.haltMessage('workspace', loaded.paths));
    }

    const slot = domain.spawn;

    if (slot === undefined) {
      return yield* Effect.fail(Workspace.haltMessage('agent.spawn', loaded.paths));
    }

    const buildLaunch = yield* launchBuilderOf(root, options);

    const target = yield* ensureWorktreeTarget(root, name, options);
    const cwd = target.cwd;
    const launch = buildLaunch(cwd, loaded.config.worktree?.shell);

    const shouldBootstrap =
      options.noBootstrap !== true &&
      (target.created || (options.dryRun && target.worktreeCommand !== undefined));

    const bootstrapSteps = shouldBootstrap
      ? yield* runBootstrapSteps(loaded.config.worktree, cwd, options.dryRun)
      : [];

    if (target.created) yield* runSnatch(cwd, options.dryRun);

    const prefixCommand = (cmd: string): string => {
      if (!options.dryRun) return cmd;
      const parts: Array<string> = [];

      if (target.worktreeCommand !== undefined) parts.push(target.worktreeCommand);

      for (const step of bootstrapSteps) parts.push(step.command);
      parts.push(cmd);

      return parts.join(' && ');
    };

    const request: Workspace.WorkspaceSpawnRequest = {
      cwd,
      name,
      focus: options.focus,
      space: options.space,
      command: launch.command,
      args: launch.args,
      prompt: launch.prompt,
    };

    if (slot.kind === 'script') {
      const plan = Workspace.scriptSlotPlan(slot, {
        domain: 'workspace',
        providerName: domain.name,
        providerLabel: domain.label,
        root,
        cwd,
        extraEnv: definedEnv([
          ['MF_MODE_CWD', cwd],
          ['MF_MODE_FOCUS', options.focus ? '1' : '0'],
          ['MF_MODE_ARGS_JSON', Schema.encodeSync(JsonStringList)(launch.args)],
          ['MF_MODE_NAME', name],
          ['MF_MODE_LABEL', name],
          ['MF_MODE_FOLDER_SLUG', Workspace.workspaceFolderSlug(name)],
          ['MF_MODE_BRANCH', target.branch],
          ['MF_MODE_SPACE', options.space],
          ['MF_MODE_COMMAND', launch.command],
          ['MF_MODE_PROMPT', launch.prompt],
          ['MF_MODE_HARNESS', launch.harness],
        ]),
        extraArgs: [launch.command, ...launch.args],
      });

      const command = prefixCommand(Workspace.describePlan(plan));

      if (options.dryRun) {
        return {
          slot: 'agent.spawn',
          provider: domain.name,
          providerLabel: domain.label,
          harness: launch.harness,
          name,
          cwd,
          branch: target.branch,
          worktreeCreated: target.created,
          command,
          dryRun: true,
        };
      }

      const res = yield* executePlan(plan, cwd);
      const parsed = Workspace.parseScriptWorkspaceOutput(res.stdout);

      return {
        slot: 'agent.spawn',
        provider: domain.name,
        providerLabel: domain.label,
        harness: launch.harness,
        name,
        cwd,
        branch: target.branch,
        worktreeCreated: target.created,
        command,
        dryRun: false,
        id: parsed.id,
        space: parsed.space,
        output: parsed.output,
      };
    }

    if (slot.preset === 'herdr-app') {
      if (launch.command.trim().length === 0) {
        return yield* Effect.fail(
          "workspace spawn got an empty --command; preset 'herdr-app' needs a command to launch. Drop --command to launch the senior-researcher or orchestrator harness.",
        );
      }

      const topology = yield* detectHerdrAppTopology();
      const local = topology === 'local';
      const host = yield* Host.Host;
      const path = yield* Path.Path;
      const machine = local ? slot.env['HERDR_MACHINE'] || undefined : undefined;

      const label = local
        ? Workspace.generateHerdrSpaceId()
        : resolveRemoteHerdrSpace(options.space);

      const space = machine !== undefined ? `${machine}/${label}` : label;

      // Herdr App starts an interactive shell before the agent. A startup exec can replace it.
      // Use Core with a non-interactive launcher and start the user's shell after the agent exits.
      const plan = Workspace.herdrCoreSpawnPlan(request, label, slot.env, {
        machine,
        path: local && machine === undefined ? (slot.env['PATH'] ?? host.env['PATH']) : undefined,
        shell:
          local && machine === undefined && path.sep === '/'
            ? host.env['SHELL'] || '/bin/sh'
            : undefined,
      });

      const appPlans = local ? Workspace.herdrAppAdoptedSpacePlans(request, space, slot.env) : [];
      const command = prefixCommand([plan, ...appPlans].map(Workspace.describePlan).join(' && '));

      if (options.dryRun) {
        return {
          slot: 'agent.spawn',
          provider: domain.name,
          providerLabel: domain.label,
          harness: launch.harness,
          name,
          cwd,
          branch: target.branch,
          worktreeCreated: target.created,
          topology,
          command,
          dryRun: true,
          space,
        };
      }

      const res = yield* executePlan(plan, cwd);

      if (local) {
        const pending = `Herdr Core started a terminal for ${space}, but Herdr App did not adopt it.`;
        yield* Effect.gen(function* () {
          const listed = yield* executePlan(
            { binary: 'herdr-app', args: ['ls'], env: slot.env },
            cwd,
          );

          const spaces = Workspace.parseHerdrAppSpaceIds(listed.stdout);

          if (spaces === undefined)
            return yield* Effect.fail('Herdr App returned an invalid space list.');

          if (!spaces.includes(space)) return yield* Effect.fail(pending);
        }).pipe(
          Effect.retry({
            times: 50,
            schedule: Schedule.spaced('100 millis'),
            while: (error) => error === pending,
          }),
        );

        for (const appPlan of appPlans) yield* executePlan(appPlan, cwd);
      }

      return {
        slot: 'agent.spawn',
        provider: domain.name,
        providerLabel: domain.label,
        harness: launch.harness,
        name,
        cwd,
        branch: target.branch,
        worktreeCreated: target.created,
        topology,
        command,
        dryRun: false,
        id: local ? space : undefined,
        space,
        output: res.stdout.trim(),
      };
    }

    const createPlan = Workspace.herdrTuiOpenPlan(request, slot.env);
    const command = prefixCommand(Workspace.describePlan(createPlan));

    if (options.dryRun) {
      const follow = ` && ${Workspace.describePlan(Workspace.herdrTuiPaneRunPlan('<pane-id>', launch.command, launch.args, launch.prompt, slot.env))}`;

      return {
        slot: 'agent.spawn',
        provider: domain.name,
        providerLabel: domain.label,
        harness: launch.harness,
        name,
        cwd,
        branch: target.branch,
        worktreeCreated: target.created,
        command: `${command}${follow}`,
        dryRun: true,
      };
    }

    const created = yield* executePlan(createPlan, cwd);
    const parsed = Workspace.parseHerdrTuiCreateOutput(created.stdout);

    if (parsed.paneId !== undefined) {
      const runPlan = Workspace.herdrTuiPaneRunPlan(
        parsed.paneId,
        launch.command,
        launch.args,
        launch.prompt,
        slot.env,
      );

      const ran = yield* executePlan(runPlan, cwd);

      return {
        slot: 'agent.spawn',
        provider: domain.name,
        providerLabel: domain.label,
        harness: launch.harness,
        name,
        cwd,
        branch: target.branch,
        worktreeCreated: target.created,
        command: `${command} && ${Workspace.describePlan(runPlan)}`,
        dryRun: false,
        id: parsed.workspaceId ?? parsed.paneId,
        output: ran.stdout.trim() || created.stdout.trim(),
      };
    }

    return {
      slot: 'agent.spawn',
      provider: domain.name,
      providerLabel: domain.label,
      harness: launch.harness,
      name,
      cwd,
      branch: target.branch,
      worktreeCreated: target.created,
      command,
      dryRun: false,
      id: parsed.workspaceId,
      output: created.stdout.trim(),
    };
  });

export interface WorkspaceCloseOptions {
  readonly cwd?: string | undefined;
  readonly id?: string | undefined;
  readonly dryRun: boolean;
}

export const workspaceClose = (
  root: string,
  options: WorkspaceCloseOptions,
): Effect.Effect<Workspace.WorkspaceActionResult, string, Services> =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const host = yield* Host.Host;
    const loaded = yield* loadValid(root);
    const domain = loaded.config.workspace;

    if (domain === undefined) {
      return yield* Effect.fail(Workspace.haltMessage('workspace', loaded.paths));
    }

    const slot = domain.close;

    if (slot === undefined) {
      return yield* Effect.fail(Workspace.haltMessage('workspace.close', loaded.paths));
    }

    const cwd = options.cwd === undefined ? root : path.resolve(root, options.cwd);

    if (slot.kind === 'script') {
      const plan = Workspace.scriptSlotPlan(slot, {
        domain: 'workspace',
        providerName: domain.name,
        providerLabel: domain.label,
        root,
        cwd,
        extraEnv: definedEnv([
          ['MF_MODE_CWD', cwd],
          ['MF_MODE_WORKSPACE_ID', options.id],
        ]),
        extraArgs: options.id !== undefined ? [options.id] : [],
      });

      const command = Workspace.describePlan(plan);

      if (options.dryRun) {
        return {
          slot: 'workspace.close',
          provider: domain.name,
          providerLabel: domain.label,
          command,
          dryRun: true,
          id: options.id,
        };
      }

      const res = yield* executePlan(plan, root);
      const parsed = Workspace.parseScriptWorkspaceOutput(res.stdout);

      return {
        slot: 'workspace.close',
        provider: domain.name,
        providerLabel: domain.label,
        command,
        dryRun: false,
        id: parsed.id ?? options.id,
        output: parsed.output,
      };
    }

    if (slot.preset === 'herdr-app') {
      const topology = yield* detectHerdrAppTopology();

      if (topology === 'local' && options.id !== undefined) {
        const plan = Workspace.herdrAppLocalClosePlan(options.id, slot.env);
        const command = Workspace.describePlan(plan);

        if (options.dryRun) {
          return {
            slot: 'workspace.close',
            provider: domain.name,
            providerLabel: domain.label,
            topology,
            command,
            dryRun: true,
            id: options.id,
          };
        }

        const res = yield* executePlan(plan, root);

        return {
          slot: 'workspace.close',
          provider: domain.name,
          providerLabel: domain.label,
          topology,
          command,
          dryRun: false,
          id: options.id,
          output: res.stdout.trim(),
        };
      }

      const targets: ReadonlyArray<string> =
        options.id !== undefined
          ? [options.id]
          : yield* Effect.gen(function* () {
              const listed = yield* executePlan(
                { binary: 'hc', args: ['ls', '--json'], cwd: root, env: slot.env },
                root,
              );

              return Workspace.parseHerdrTerminalsForCwd(
                listed.stdout,
                cwd,
                host.env['HC_TERMINAL_ID'],
              );
            });

      if (targets.length === 0) {
        return {
          slot: 'workspace.close',
          provider: domain.name,
          providerLabel: domain.label,
          topology,
          command: 'none (no matching live terminals)',
          dryRun: options.dryRun,
          output: `No live herdr-app terminals matched ${cwd}.`,
        };
      }

      const plans = targets.map((id) => Workspace.herdrAppClosePlan(id, slot.env));
      const command = plans.map(Workspace.describePlan).join(' && ');

      if (options.dryRun) {
        return {
          slot: 'workspace.close',
          provider: domain.name,
          providerLabel: domain.label,
          topology,
          command,
          dryRun: true,
          id: targets.join(','),
        };
      }

      for (const plan of plans) yield* executePlan(plan, root);

      return {
        slot: 'workspace.close',
        provider: domain.name,
        providerLabel: domain.label,
        topology,
        command,
        dryRun: false,
        id: targets.join(','),
        output: `Closed ${targets.join(', ')}.`,
      };
    }

    if (options.id === undefined || options.id.trim().length === 0) {
      return yield* Effect.fail(
        "workspace close requires --id <workspace-id> when using preset 'herdr-tui'.",
      );
    }

    const plan = Workspace.herdrTuiClosePlan(options.id, slot.env);
    const command = Workspace.describePlan(plan);

    if (options.dryRun) {
      return {
        slot: 'workspace.close',
        provider: domain.name,
        providerLabel: domain.label,
        command,
        dryRun: true,
        id: options.id,
      };
    }

    const res = yield* executePlan(plan, root);

    return {
      slot: 'workspace.close',
      provider: domain.name,
      providerLabel: domain.label,
      command,
      dryRun: false,
      id: options.id,
      output: res.stdout.trim(),
    };
  });

// ---------------------------------------------------------------------------
// Issue actions: create / view
// ---------------------------------------------------------------------------

export interface IssueCreateOptions {
  readonly title: string;
  readonly body?: string | undefined;
  readonly bodyFile?: string | undefined;
  readonly labels: ReadonlyArray<string>;
  readonly assignees: ReadonlyArray<string>;
  readonly repo?: string | undefined;
  readonly team?: string | undefined;
  readonly dryRun: boolean;
}

export interface IssueCommandResult {
  readonly dryRun: boolean;
  readonly command: string;
  readonly provider: string;
  readonly providerLabel: string;
  readonly issue?: Workspace.IssueRecord | undefined;
}

export const issueCreate = (
  root: string,
  options: IssueCreateOptions,
): Effect.Effect<IssueCommandResult, string, Services> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const loaded = yield* loadValid(root);
    const domain = loaded.config.issue;

    if (domain === undefined) {
      return yield* Effect.fail(Workspace.haltMessage('issue', loaded.paths));
    }

    const slot = domain.create;

    if (slot === undefined) {
      return yield* Effect.fail(Workspace.haltMessage('issue.create', loaded.paths));
    }

    const body =
      options.bodyFile !== undefined
        ? yield* fs
            .readFileString(path.resolve(root, options.bodyFile))
            .pipe(
              Effect.mapError(
                (err) => `Cannot read --body-file '${options.bodyFile}': ${err.message}`,
              ),
            )
        : options.body;

    const request: Workspace.IssueCreateRequest = {
      title: options.title,
      body,
      labels: options.labels,
      assignees: options.assignees,
      repo: options.repo,
      team: options.team,
    };

    const plan =
      slot.kind === 'script'
        ? Workspace.scriptSlotPlan(slot, {
            domain: 'issue',
            providerName: domain.name,
            providerLabel: domain.label,
            root,
            extraEnv: definedEnv([
              ['MF_MODE_ISSUE_TITLE', request.title],
              ['MF_MODE_ISSUE_BODY', request.body ?? ''],
              ['MF_MODE_ISSUE_LABELS', request.labels.join(',')],
              ['MF_MODE_ISSUE_ASSIGNEES', request.assignees.join(',')],
              ['MF_MODE_ISSUE_REPO', request.repo],
              ['MF_MODE_ISSUE_TEAM', request.team],
            ]),
            extraArgs: [],
          })
        : slot.preset === 'github'
          ? Workspace.githubCreatePlan(request, root, slot.env)
          : Workspace.linearCreatePlan(request, root, slot.env);

    const command = Workspace.describePlan(plan);

    if (options.dryRun) {
      return { dryRun: true, command, provider: domain.name, providerLabel: domain.label };
    }

    const res = yield* executePlan(plan, root);

    const issue =
      slot.kind === 'script'
        ? Workspace.parseScriptIssueOutput(res.stdout, domain.name, domain.label, '', request.title)
        : slot.preset === 'github'
          ? Workspace.parseGithubCreatedIssue(res.stdout, domain.label, request.title)
          : Workspace.parseLinearCreatedIssue(res.stdout, domain.label, request.title);

    return { dryRun: false, command, provider: domain.name, providerLabel: domain.label, issue };
  });

export interface IssueViewOptions {
  readonly id: string;
  readonly repo?: string | undefined;
  readonly dryRun: boolean;
}

export const issueView = (
  root: string,
  options: IssueViewOptions,
): Effect.Effect<IssueCommandResult, string, Services> =>
  Effect.gen(function* () {
    const loaded = yield* loadValid(root);
    const domain = loaded.config.issue;

    if (domain === undefined) {
      return yield* Effect.fail(Workspace.haltMessage('issue', loaded.paths));
    }

    const slot = domain.view;

    if (slot === undefined) {
      return yield* Effect.fail(Workspace.haltMessage('issue.view', loaded.paths));
    }

    const request: Workspace.IssueViewRequest = {
      id: options.id,
      repo: options.repo,
    };

    const plan =
      slot.kind === 'script'
        ? Workspace.scriptSlotPlan(slot, {
            domain: 'issue',
            providerName: domain.name,
            providerLabel: domain.label,
            root,
            extraEnv: definedEnv([
              ['MF_MODE_ISSUE_ID', request.id],
              ['MF_MODE_ISSUE_REPO', request.repo],
            ]),
            extraArgs: [request.id],
          })
        : slot.preset === 'github'
          ? Workspace.githubViewPlan(request, root, slot.env)
          : Workspace.linearViewPlan(request, root, slot.env);

    const command = Workspace.describePlan(plan);

    if (options.dryRun) {
      return { dryRun: true, command, provider: domain.name, providerLabel: domain.label };
    }

    const res = yield* executePlan(plan, root);

    const issue =
      slot.kind === 'script'
        ? Workspace.parseScriptIssueOutput(res.stdout, domain.name, domain.label, request.id)
        : slot.preset === 'github'
          ? Workspace.parseGithubViewedIssue(res.stdout, domain.label, request.id)
          : Workspace.parseLinearViewedIssue(res.stdout, domain.label, request.id);

    return { dryRun: false, command, provider: domain.name, providerLabel: domain.label, issue };
  });
