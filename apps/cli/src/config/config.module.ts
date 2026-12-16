import { Crypto, Data, Effect, FileSystem, Path, Schema, Struct } from 'effect';
import type { PlatformError } from 'effect/PlatformError';
import {
  ARTIFACT_KINDS,
  HASH_PATTERN,
  isSafeRelativePath,
  type ArtifactForm,
} from '../modules/manifest/index.js';
import { DOMAINS, type DomainId, resolveDomain } from '../registry/domains.ts';

/**
 * The repository's montflow intent (`config.json`, edited by people) and what
 * montflow installed (`lock.json`, written by doctor), both owned by the CLI.
 *
 * Every domain's slice is typed here, so the CLI decodes the whole file
 * without importing a domain package. Unknown keys at any level are decode
 * errors.
 */

export const CONFIG_FILE = '.agents/@montflow/config.json';

export const LOCK_FILE = '.agents/@montflow/lock.json';

/** The `$schema` every written config carries: the schema of the installed CLI. */
export const SCHEMA_REF = '../../node_modules/@montflow/cli/config.schema.json';

/** Config files montflow 0.x read. Any of them present means the repo was not upgraded. */
export const LEGACY_FILES = [
  '.agents/@montflow/mode/workspace.json',
  '.agents/@montflow/mode/roles.json',
  '.agents/@montflow/worktree.json',
] as const;

export const UPGRADE_GUIDE = 'https://github.com/montflow/montflow#upgrading-to-10';

// ---------------------------------------------------------------------------
// Config: one strict slice per domain
// ---------------------------------------------------------------------------

/** A skill name, a glob over names (`*`, `?`), or `group:<name>` matching a skill's `groups:`. */
export const Selector = Schema.String.check(
  Schema.isPattern(/^(?:group:[a-z0-9]+(?:-[a-z0-9]+)*|[a-z0-9*?]+(?:-[a-z0-9*?]+)*)$/u),
);

export const SkillsConfig = Schema.Struct({
  include: Schema.optionalKey(Schema.Array(Selector)),
  exclude: Schema.optionalKey(Schema.Array(Selector)),
  eject: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
});

export type SkillsConfig = typeof SkillsConfig.Type;

export const TRAIT_PACKS = {
  coding: { required: true, description: 'General coding and review preferences.' },
  effect: { required: false, description: 'Preferences for projects using Effect.' },
} as const;

export const DECISION_MODEL_PROVIDERS = ['openrouter'] as const;

export type DecisionModelProvider = (typeof DECISION_MODEL_PROVIDERS)[number];

export const TraitsEvaluateModelConfig = Schema.Struct({
  openrouter: Schema.optionalKey(Schema.NonEmptyString),
});

export type TraitsEvaluateModelConfig = typeof TraitsEvaluateModelConfig.Type;

export const TraitsEvaluateConfig = Schema.Struct({
  model: Schema.optionalKey(TraitsEvaluateModelConfig),
  exclude: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
});

export type TraitsEvaluateConfig = typeof TraitsEvaluateConfig.Type;

export const TraitsConfig = Schema.Struct({
  pack: Schema.optionalKey(
    Schema.Struct({
      coding: Schema.optionalKey(Schema.Literal(true)),
      effect: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  evaluate: Schema.optionalKey(TraitsEvaluateConfig),
});

export type TraitsConfig = typeof TraitsConfig.Type;

/** Harnesses a role candidate can name. */
export const HARNESSES = ['claude-code', 'codex', 'opencode', 'pi', 'antigravity'] as const;

export type Harness = (typeof HARNESSES)[number];

export const Candidate = Schema.Struct({
  harness: Schema.Literals(HARNESSES),
  model: Schema.NonEmptyString,
  effort: Schema.optionalKey(Schema.NonEmptyString),
});

export type Candidate = typeof Candidate.Type;

/** Candidates in preference order; the first available one wins the seat. */
export const Seat = Schema.Array(Candidate);

export type Seat = typeof Seat.Type;

/** Each role's seats, keyed by role name. */
export const Roles = Schema.Record(Schema.String, Schema.Array(Seat));

export type Roles = typeof Roles.Type;

export const EnvMap = Schema.Record(Schema.String, Schema.String);

export type EnvMap = typeof EnvMap.Type;

export const SlotConfig = Schema.Struct({
  script: Schema.NonEmptyString,
  args: Schema.optionalKey(Schema.Array(Schema.String)),
  env: Schema.optionalKey(EnvMap),
});

export type SlotConfig = typeof SlotConfig.Type;

export const WorkspaceDomainConfig = Schema.Struct({
  preset: Schema.optionalKey(Schema.NonEmptyString),
  name: Schema.optionalKey(Schema.NonEmptyString),
  label: Schema.optionalKey(Schema.NonEmptyString),
  open: Schema.optionalKey(SlotConfig),
  spawn: Schema.optionalKey(SlotConfig),
  close: Schema.optionalKey(SlotConfig),
  env: Schema.optionalKey(EnvMap),
});

export type WorkspaceDomainConfig = typeof WorkspaceDomainConfig.Type;

export const IssueDomainConfig = Schema.Struct({
  preset: Schema.optionalKey(Schema.NonEmptyString),
  name: Schema.optionalKey(Schema.NonEmptyString),
  label: Schema.optionalKey(Schema.NonEmptyString),
  create: Schema.optionalKey(SlotConfig),
  view: Schema.optionalKey(SlotConfig),
  env: Schema.optionalKey(EnvMap),
});

export type IssueDomainConfig = typeof IssueDomainConfig.Type;

export const CommandArgv = Schema.NonEmptyArray(Schema.NonEmptyString);

export type CommandArgv = typeof CommandArgv.Type;

export const BootstrapStepConfig = Schema.Union([
  CommandArgv,
  Schema.Struct({
    name: Schema.optionalKey(Schema.NonEmptyString),
    cmd: CommandArgv,
  }),
]);

export type BootstrapStepConfig = typeof BootstrapStepConfig.Type;

/** The shell and bootstrap steps `mf mode workspace` runs in a new worktree. */
export const WorkspaceWorktreeConfig = Schema.Struct({
  shell: Schema.optionalKey(CommandArgv),
  bootstrap: Schema.optionalKey(Schema.Array(BootstrapStepConfig)),
});

export type WorkspaceWorktreeConfig = typeof WorkspaceWorktreeConfig.Type;

export const ExtendsValue = Schema.Union([
  Schema.NonEmptyString,
  Schema.Array(Schema.NonEmptyString),
]);

export type ExtendsValue = typeof ExtendsValue.Type;

/** The repo's workspace and issue providers; the personal file adds `version` to these fields. */
export const RepoWorkspace = Schema.Struct({
  extends: Schema.optionalKey(ExtendsValue),
  workspace: Schema.optionalKey(WorkspaceDomainConfig),
  issue: Schema.optionalKey(IssueDomainConfig),
  worktree: Schema.optionalKey(WorkspaceWorktreeConfig),
});

export type RepoWorkspace = typeof RepoWorkspace.Type;

export const ModeConfig = Schema.Struct({
  roles: Schema.optionalKey(Roles),
  workspace: Schema.optionalKey(RepoWorkspace),
});

export type ModeConfig = typeof ModeConfig.Type;

/**
 * `copy` lists git-ignored files or globs to copy from the main worktree. `setup` lists
 * argv arrays run in the new worktree after the copy, each must exit 0.
 */
export const WorktreeConfig = Schema.Struct({
  copy: Schema.optionalKey(Schema.Array(Schema.String)),
  setup: Schema.optionalKey(Schema.Array(Schema.NonEmptyArray(Schema.String))),
});

export type WorktreeConfig = typeof WorktreeConfig.Type;

/** A domain with nothing to configure yet: an object with no keys. */
const NoConfig = Schema.Record(Schema.String, Schema.Never);

/** Every domain's config slice. A `DomainId` without one does not compile. */
export const DOMAIN_CONFIG = {
  skills: SkillsConfig,
  prompts: NoConfig,
  profiles: NoConfig,
  references: NoConfig,
  principles: NoConfig,
  traits: TraitsConfig,
  playbooks: NoConfig,
  mode: ModeConfig,
  worktree: WorktreeConfig,
  wiki: NoConfig,
} satisfies Record<DomainId, Schema.Top>;

export const Config = Schema.Struct({
  $schema: Schema.optionalKey(Schema.String),
  ...Struct.map(DOMAIN_CONFIG, Schema.optionalKey),
});

export type Config = typeof Config.Type;

export const traitPackEnabled = (config: Config, pack: string): boolean =>
  Object.entries(TRAIT_PACKS).some(
    ([name, definition]) =>
      name === pack &&
      (definition.required ||
        Object.entries(config.traits?.pack ?? {}).some(
          ([selected, enabled]) => selected === name && enabled,
        )),
  );

// ---------------------------------------------------------------------------
// Lock
// ---------------------------------------------------------------------------

/** The lock owner of a standalone skill installed by `mf skills sync`. */
export const STANDALONE_OWNER = 'montflow';

/** Doctor's view of one installed artifact. */
export type ArtifactState = 'managed' | 'edited' | 'orphan' | 'user';

const ArtifactPath = Schema.String.check(
  Schema.makeFilter(isSafeRelativePath, {
    expected: 'a repo-relative path with forward slashes',
  }),
);

export const LockEntry = Schema.Struct({
  kind: Schema.Literals(ARTIFACT_KINDS),
  /** The owning package, or `montflow` for a standalone skill. */
  package: Schema.String.check(
    Schema.isPattern(/^(?:montflow|@montflow\/[a-z0-9]+(?:-[a-z0-9]+)*)$/u),
  ),
  hash: Schema.String.check(Schema.isPattern(HASH_PATTERN)),
});

export type LockEntry = typeof LockEntry.Type;

export const Lock = Schema.Struct({
  /** The montflow version that wrote the artifacts on disk. */
  montflow: Schema.NonEmptyString,
  /** Keyed by repo-relative target path. */
  artifacts: Schema.Record(ArtifactPath, LockEntry),
});

export type Lock = typeof Lock.Type;

// ---------------------------------------------------------------------------
// Reading and writing
// ---------------------------------------------------------------------------

export class ConfigFileError extends Data.TaggedError('ConfigFileError')<{
  /** Repo-relative path of the file. */
  readonly file: string;
  readonly problem: string;
}> {
  override get message(): string {
    return `${this.file}: ${this.problem}`;
  }
}

export class LegacyConfigError extends Data.TaggedError('LegacyConfigError')<{
  /** Repo-relative paths of the montflow 0.x config files found. */
  readonly files: ReadonlyArray<string>;
}> {
  override get message(): string {
    return [
      `Found montflow 0.x config: ${this.files.join(', ')}.`,
      `montflow 1.0 reads ${CONFIG_FILE} instead. Follow "Upgrading to 1.0": ${UPGRADE_GUIDE}`,
    ].join('\n');
  }
}

type FileServices = FileSystem.FileSystem | Path.Path;

const STRICT = { onExcessProperty: 'error', errors: 'all' } as const;

const ConfigJson = Schema.fromJsonString(Config, { space: 2 });

const LockJson = Schema.fromJsonString(Lock, { space: 2 });

const fileError = (file: string) => (error: { readonly message: string }) =>
  new ConfigFileError({ file, problem: error.message });

/** Decode a file under `root`; undefined when it does not exist. */
const readJsonFile = <A>(
  root: string,
  file: string,
  codec: Schema.Codec<A, string>,
): Effect.Effect<A | undefined, ConfigFileError, FileServices> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const location = path.join(root, file);

    if (!(yield* fs.exists(location))) return undefined;

    const text = yield* fs.readFileString(location);

    return yield* Schema.decodeUnknownEffect(codec)(text, STRICT);
  }).pipe(Effect.mapError(fileError(file)));

/** Write a file under `root` through a sibling temp file and a rename. */
const writeJsonFile = <A>(
  root: string,
  file: string,
  codec: Schema.Codec<A, string>,
  value: A,
): Effect.Effect<void, ConfigFileError, FileServices> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const location = path.join(root, file);
    const directory = path.dirname(location);
    const text = yield* Schema.encodeEffect(codec)(value);
    yield* fs.makeDirectory(directory, { recursive: true });
    const temporary = yield* fs.makeTempFileScoped({ directory, prefix: '.mf-' });
    yield* fs.writeFileString(temporary, `${text}\n`);
    yield* fs.rename(temporary, location);
  }).pipe(Effect.scoped, Effect.mapError(fileError(file)));

/** The repo's config; `{}` when it has none. */
export const readConfig = (root: string): Effect.Effect<Config, ConfigFileError, FileServices> =>
  readJsonFile(root, CONFIG_FILE, ConfigJson).pipe(Effect.map((config) => config ?? {}));

/** Write the config as two-space JSON, `$schema` first. */
export const writeConfig = (
  root: string,
  config: Config,
): Effect.Effect<void, ConfigFileError, FileServices> =>
  writeJsonFile(root, CONFIG_FILE, ConfigJson, { ...config, $schema: SCHEMA_REF });

/** Read, change, and write the config; returns the changed config. */
export const updateConfig = (
  root: string,
  change: (config: Config) => Config,
): Effect.Effect<Config, ConfigFileError, FileServices> =>
  Effect.gen(function* () {
    const next = change(yield* readConfig(root));
    yield* writeConfig(root, next);

    return next;
  });

/** The repo's lock; undefined before doctor first writes it. */
export const readLock = (
  root: string,
): Effect.Effect<Lock | undefined, ConfigFileError, FileServices> =>
  readJsonFile(root, LOCK_FILE, LockJson);

const byCodePoint = (left: string, right: string): number =>
  left < right ? -1 : left > right ? 1 : 0;

/** Write the lock with its artifacts sorted by path, so reruns diff cleanly. */
export const writeLock = (
  root: string,
  lock: Lock,
): Effect.Effect<void, ConfigFileError, FileServices> =>
  writeJsonFile(root, LOCK_FILE, LockJson, {
    montflow: lock.montflow,
    artifacts: Object.fromEntries(
      Object.entries(lock.artifacts).toSorted(([left], [right]) => byCodePoint(left, right)),
    ),
  });

/** Fail when any montflow 0.x config file is still in the repo. */
export const checkLegacy = (root: string): Effect.Effect<void, LegacyConfigError, FileServices> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const files = yield* Effect.filter(LEGACY_FILES, (file) =>
      fs.exists(path.join(root, file)).pipe(Effect.orElseSucceed(() => false)),
    );

    if (files.length > 0) return yield* new LegacyConfigError({ files });
  });

/**
 * One warning per package the config declares or the lock lists but the repo
 * does not have installed.
 * @param config - the decoded config
 * @param lock - the decoded lock, if any
 * @param installed - names of the packages resolvable from the repo root
 * @returns the warning lines, in domain order then lock order
 */
export const undeclaredWarnings = (
  config: Config,
  lock: Lock | undefined,
  installed: ReadonlySet<string>,
): ReadonlyArray<string> => {
  const warned = new Set<string>();
  const lines: Array<string> = [];

  for (const spec of DOMAINS) {
    if (config[spec.id] === undefined || installed.has(spec.packageName)) continue;
    warned.add(spec.packageName);
    lines.push(
      `warning: config.json declares "${spec.id}" but ${spec.packageName} is not installed. Run: mf packages install ${spec.id}`,
    );
  }

  for (const entry of Object.values(lock?.artifacts ?? {})) {
    const owner = entry.package;

    if (owner === STANDALONE_OWNER || installed.has(owner) || warned.has(owner)) continue;
    warned.add(owner);
    lines.push(
      `warning: lock.json lists artifacts of ${owner} but it is not installed. Run: mf packages install ${resolveDomain(owner)?.id ?? owner}`,
    );
  }

  return lines;
};

// ---------------------------------------------------------------------------
// Hashing
// ---------------------------------------------------------------------------

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');

/**
 * Files an OS drops into any folder it shows. A tree's hash skips them, so the
 * lock records the same hash on every machine.
 */
const OS_JUNK_FILES: ReadonlySet<string> = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

/** A tree artifact's files, keyed by `/`-separated path relative to the tree root. */
export type ArtifactBytes = Readonly<Record<string, Uint8Array>>;

/**
 * Content hash of a file artifact: the sha256 of its bytes.
 * @param bytes - the file's bytes
 * @returns `sha256-<hex>`
 */
export const hashFileBytes = (
  bytes: Uint8Array,
): Effect.Effect<string, PlatformError, Crypto.Crypto> =>
  Effect.gen(function* () {
    const crypto = yield* Crypto.Crypto;

    return `sha256-${hex(yield* crypto.digest('SHA-256', bytes))}`;
  });

/**
 * Content hash of a tree artifact: `<relpath>\0<bytes>\0` for every file but
 * OS junk, sorted by path.
 * @param files - the tree's files
 * @returns `sha256-<hex>`
 */
export const hashTreeBytes = (
  files: ArtifactBytes,
): Effect.Effect<string, PlatformError, Crypto.Crypto> => {
  const encoder = new TextEncoder();

  const chunks = Object.entries(files)
    .filter(([file]) => !OS_JUNK_FILES.has(file.split('/').at(-1) ?? file))
    .toSorted(([left], [right]) => byCodePoint(left, right))
    .flatMap(([file, bytes]) => [encoder.encode(`${file}\0`), bytes, encoder.encode('\0')]);

  return hashFileBytes(Uint8Array.from(chunks.flatMap((chunk) => Array.from(chunk))));
};

/**
 * Content hash of an installed artifact, as the lock records it.
 * @param root - the repo root
 * @param target - the artifact's repo-relative path
 * @param form - whether the artifact is a file or a tree
 * @returns `sha256-<hex>`
 */
export const hashArtifact = (
  root: string,
  target: string,
  form: ArtifactForm,
): Effect.Effect<string, PlatformError, FileServices | Crypto.Crypto> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const location = path.join(root, target);

    if (form === 'file') return yield* hashFileBytes(yield* fs.readFile(location));

    const entries = yield* fs.readDirectory(location, { recursive: true });

    const files = yield* Effect.filter(entries, (entry) =>
      fs.stat(path.join(location, entry)).pipe(Effect.map((info) => info.type === 'File')),
    );

    const bytes: Record<string, Uint8Array> = {};

    for (const file of files) {
      bytes[file.split(path.sep).join('/')] = yield* fs.readFile(path.join(location, file));
    }

    return yield* hashTreeBytes(bytes);
  });
