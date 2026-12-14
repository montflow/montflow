import { NodeCrypto, NodeFileSystem, NodePath } from '@effect/platform-node';
import {
  type Crypto,
  Data,
  Effect,
  Equal,
  FileSystem,
  Layer,
  Match,
  Path,
  Predicate,
  Result,
  Schema,
} from 'effect';
import {
  type ArtifactState,
  type Config,
  LOCK_FILE,
  type Lock,
  hashArtifact,
  readConfig,
  readLock,
  writeLock,
} from '../../config/index.js';
import { type Row, defineOutput } from '../contract/index.js';
import {
  EXTENSION_STORE,
  FILE_EXTENSION,
  INSTALL_ROOT,
  ARTIFACT_FORMS,
  ARTIFACT_KINDS,
  REQUIRED_TREE_FILE,
  expectedTarget,
  type LoadedManifest,
  type ArtifactEntry,
  type ArtifactKind,
  type ArtifactManifest,
} from '../manifest/index.js';
import type { EmbeddedPayload, PayloadFiles } from '../embed/index.js';
import cliPackage from '../../../package.json' with { type: 'json' };

/**
 * The one install/compare engine behind every `mf-* doctor`.
 *
 * Repair is the default; `check` reports only and writes nothing — not a temp
 * file, not a `makeDirectory`, not the lock. Both modes read the same manifest
 * and the same packaged bytes, so a payload cannot be installable but
 * unverifiable.
 *
 * `lock.json` records what doctor installed and its hash, which is how doctor
 * tells its own unedited copy from a local edit, a payload the package dropped,
 * and a user's artifact it must never touch. The manifest's `retired`
 * tombstones do the same for a dropped copy the lock does not name.
 */

/** The montflow release this build belongs to: one version for the fixed group. */
export const MONTFLOW_VERSION = cliPackage.version;

/** Locate the package from a doctor source module or its flat dist bundle. */
export const doctorPackageRoot = (moduleDir: string): string =>
  /(?:^|[/\\])dist$/.test(moduleDir) ? `${moduleDir}/..` : `${moduleDir}/../../..`;

/** Stable codes for every failure a payload can report. */
export type DoctorCode =
  | 'doctor.manifest-missing'
  | 'doctor.read'
  | 'doctor.write'
  | 'doctor.create'
  | 'doctor.payload'
  | 'doctor.invalid'
  | 'doctor.symlink'
  | 'doctor.not-file'
  | 'doctor.config';

/**
 * A coded failure carried on a `blocked` payload instead of aborting the run,
 * so the cause chain, path, and class survive to the report.
 */
export class DoctorError extends Data.TaggedError('@montflow/DoctorError')<{
  /** Stable, greppable failure class. */
  readonly code: DoctorCode;
  /** File or directory the operation failed on. */
  readonly path: string;
  /** Operation that failed. */
  readonly operation: string;
  /** What went wrong, as a human sentence. */
  readonly problem: string;
  /** Preserved underlying failure. */
  readonly cause?: unknown;
  /** Concrete edit or command that repairs this payload. */
  readonly fix?: string;
}> {}

const NodeLive = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer, NodeCrypto.layer);

type DoctorServices = FileSystem.FileSystem | Path.Path | Crypto.Crypto;

const reasonOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/** True when a platform failure is the absence of a path, not a denial. */
const isNotFound = (cause: unknown): boolean =>
  Predicate.hasProperty(cause, 'reason') && Predicate.isTagged(cause.reason, 'NotFound');

/** A failure being filled in, so absent optional fields stay absent. */
interface MutableDoctorError {
  code: DoctorCode;
  path: string;
  operation: string;
  problem: string;
  cause?: unknown;
  fix?: string;
}

/** Build one coded failure, preserving the cause and omitting absent optionals. */
const doctorError = (input: {
  readonly code: DoctorCode;
  readonly path: string;
  readonly operation: string;
  readonly problem: string;
  readonly cause?: unknown;
  readonly fix?: string | undefined;
}): DoctorError => {
  const built: MutableDoctorError = {
    code: input.code,
    path: input.path,
    operation: input.operation,
    problem: input.problem,
  };

  if (input.cause !== undefined) built.cause = input.cause;

  if (input.fix !== undefined) built.fix = input.fix;

  return new DoctorError(built);
};

/** Check mode statuses. */
export type CheckStatus = 'ok' | 'missing' | 'stale' | 'mismatched' | 'blocked';

/** Repair mode statuses. `removed` is an orphan doctor deleted. */
export type RepairStatus = 'present' | 'installed' | 'repaired' | 'removed' | 'blocked';

/** Every status one payload can report. */
export type PayloadStatusValue = CheckStatus | RepairStatus;

/** Outcome for one manifest entry, orphan, or user artifact. */
export interface PayloadInstall {
  /** Artifact kind; always set by the engine. */
  readonly kind?: ArtifactKind;
  readonly name: string;
  readonly status: PayloadStatusValue;
  /** Whose copy it is, measured against the lock; always set by the engine. */
  readonly state?: ArtifactState;
  /** Package location the payload came from, or `embedded in this build`. */
  readonly source: string;
  /** Where the payload lives in the workspace. */
  readonly target: string;
  /** One-line explanation of what differed or what doctor did. */
  readonly detail?: string;
  /** Installed files the package does not ship; never drift, never removed. */
  readonly extras?: ReadonlyArray<string>;
  /** Coded failure for a `blocked` payload; absent otherwise. */
  readonly failure?: DoctorError;
}

/** Outcome of one doctor run. */
export interface PayloadDoctorResult {
  /** `drifted` on anything unhealthy, `installed` when repair wrote, else `ok`/`present`. */
  readonly status: 'ok' | 'present' | 'installed' | 'drifted';
  /** True when nothing is missing, stale, mismatched, or blocked. */
  readonly healthy: boolean;
  /** Workspace root the payloads live under. */
  readonly root: string;
  /** Package the manifest belongs to. */
  readonly package: string;
  /** What the report calls the payload set, e.g. `skills`. */
  readonly subject: string;
  /** One outcome per manifest entry, in manifest order, then one per orphan. */
  readonly payloads: ReadonlyArray<PayloadInstall>;
  /** Payloads of kind `skill`. */
  readonly skills: ReadonlyArray<PayloadInstall>;
  /** Payloads of kind `profile`. */
  readonly profiles: ReadonlyArray<PayloadInstall>;
  /** Payloads of kind `prompt`. */
  readonly prompts: ReadonlyArray<PayloadInstall>;
  /** Payloads of kind `principle`. */
  readonly principles: ReadonlyArray<PayloadInstall>;
  /** Payloads of kind `playbook`. */
  readonly playbooks: ReadonlyArray<PayloadInstall>;
  /** Entries of this package's stores that montflow did not install: reported, never touched. */
  readonly user: ReadonlyArray<PayloadInstall>;
  /** Set when the lock was written by another montflow version than this build. */
  readonly montflowUpdate?: { readonly from: string; readonly to: string } | undefined;
  /** A manifest that could not be read is a blocked run, never an empty success. */
  readonly manifestFailure?: DoctorError;
  /** `config.json` or `lock.json` that cannot be read, or a lock that cannot be written. */
  readonly configFailure?: DoctorError | undefined;
  /** Human-readable report. */
  readonly message: string;
}

/** A lock entry a caller asks doctor to retire as an orphan, and why. */
export interface RetiredArtifact {
  /** The lock key: the artifact's repo-relative path. */
  readonly path: string;
  /** Why it is no longer wanted, shown in the report. */
  readonly reason: string;
}

/** What doctor read before deciding anything. */
export interface InstalledState {
  readonly config: Config;
  readonly lock: Lock | undefined;
}

/** How to run: repair what can be repaired, or only report. */
export interface DoctorOptions {
  /** Report only — never write. */
  readonly check?: boolean;
  /** Package root that owns the manifest's `source` paths. */
  readonly packageRoot: string;
  /** The generated embed carried by the caller's compiled binary. */
  readonly embedded: EmbeddedPayload;
  /** How the caller reaches doctor, used in the repair line. */
  readonly invocation?: string | undefined;
  /** What the report calls the payload set. */
  readonly subject?: string | undefined;
  /** Optional per-package validation of packaged file bytes (prompts). */
  readonly validate?: ((entry: ArtifactEntry, text: string) => string | undefined) | undefined;
  /** Decide whether to install an entry assigned to an artifact pack. */
  readonly packEnabled?: (config: Config, pack: string) => boolean;
  /**
   * Lock entries of any owner to treat as orphans, e.g. the standalone skills
   * the config deselects. Doctor only ever retires its own package's entries
   * and tombstones otherwise.
   */
  readonly retire?:
    | ((
        installed: InstalledState,
      ) => Effect.Effect<ReadonlyArray<RetiredArtifact>, never, FileSystem.FileSystem | Path.Path>)
    | undefined;
}

/** A packaged payload's files and where they came from. */
export interface ResolvedPayload {
  readonly files: PayloadFiles;
  readonly origin: 'package' | 'embedded';
  /** Human-readable location shown in the report. */
  readonly source: string;
}

/** One file's contents, or undefined when it is absent. */
const readIfPresent = (
  fs: FileSystem.FileSystem,
  file: string,
): Effect.Effect<string | undefined> =>
  fs.readFileString(file).pipe(Effect.orElseSucceed(() => undefined));

/**
 * Every file under a directory as a `/`-separated path relative to it, dot
 * entries skipped at every level, or undefined when a directory cannot be
 * listed or an entry is neither a file nor a directory.
 */
const listTreeFiles = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  dir: string,
  prefix = '',
): Effect.Effect<ReadonlyArray<string> | undefined> =>
  Effect.gen(function* () {
    const listed = yield* fs.readDirectory(dir).pipe(Effect.result);

    if (Result.isFailure(listed)) return undefined;
    const files: Array<string> = [];

    for (const entry of listed.success.filter((name) => !name.startsWith('.')).toSorted()) {
      const info = yield* fs.stat(path.join(dir, entry)).pipe(Effect.result);

      if (Result.isFailure(info)) return undefined;

      if (info.success.type === 'Directory') {
        const nested = yield* listTreeFiles(fs, path, path.join(dir, entry), `${prefix}${entry}/`);

        if (nested === undefined) return undefined;
        files.push(...nested);
      } else if (info.success.type === 'File') {
        files.push(`${prefix}${entry}`);
      } else {
        return undefined;
      }
    }

    return files;
  });

/** Read every file of a tree, nested directories included, or undefined when it is not a complete tree. */
const readTreeFromPackage = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  dir: string,
  required: string | undefined,
): Effect.Effect<PayloadFiles | undefined> =>
  Effect.gen(function* () {
    const names = yield* listTreeFiles(fs, path, dir);

    if (names === undefined) return undefined;

    if (required !== undefined && !names.includes(required)) return undefined;
    const files: Record<string, string> = {};

    for (const name of names) {
      const text = yield* readIfPresent(fs, path.join(dir, name));

      if (text === undefined) return undefined;
      files[name] = text;
    }

    return files;
  });

/** Resolve one entry, preferring the package directory and falling back to the embed. */
export const resolvePayload = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  packageRoot: string,
  entry: ArtifactEntry,
  embedded: EmbeddedPayload,
): Effect.Effect<ResolvedPayload | undefined> =>
  Effect.gen(function* () {
    const source = path.join(packageRoot, entry.source);

    const fromDisk =
      ARTIFACT_FORMS[entry.kind] === 'tree'
        ? yield* readTreeFromPackage(fs, path, source, REQUIRED_TREE_FILE[entry.kind])
        : yield* readIfPresent(fs, source).pipe(
            Effect.map((text) => {
              if (text === undefined) return undefined;
              const basename = entry.source.split('/').at(-1) ?? entry.source;

              return { [basename]: text } satisfies PayloadFiles;
            }),
          );

    if (fromDisk !== undefined) {
      return { files: fromDisk, origin: 'package', source } satisfies ResolvedPayload;
    }

    const files = embedded[entry.kind]?.[entry.name];

    return files === undefined
      ? undefined
      : ({ files, origin: 'embedded', source: 'embedded in this build' } satisfies ResolvedPayload);
  });

/** An installed tree, described without following symbolic links. */
const InstalledTreeSchema = Schema.Union([
  Schema.Struct({ kind: Schema.tag('absent') }),
  Schema.Struct({ kind: Schema.tag('symlink'), link: Schema.String }),
  Schema.Struct({ kind: Schema.tag('unusable'), failure: Schema.instanceOf(DoctorError) }),
  Schema.Struct({
    kind: Schema.tag('directory'),
    names: Schema.Array(Schema.String),
    files: Schema.Record(Schema.String, Schema.String),
    failures: Schema.Record(Schema.String, Schema.instanceOf(DoctorError)),
  }),
]).pipe(Schema.toTaggedUnion('kind'));

type InstalledTree = typeof InstalledTreeSchema.Type;

/** Read an installed tree without ever following a symbolic link. */
const readInstalledTree = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  target: string,
): Effect.Effect<InstalledTree> =>
  Effect.gen(function* () {
    const link = yield* fs.readLink(target).pipe(Effect.result);

    if (Result.isSuccess(link)) return { kind: 'symlink', link: link.success };

    const info = yield* fs.stat(target).pipe(Effect.result);

    if (Result.isFailure(info)) {
      if (isNotFound(info.failure)) return { kind: 'absent' };

      return {
        kind: 'unusable',
        failure: doctorError({
          code: 'doctor.read',
          path: target,
          operation: 'stat',
          problem: `cannot stat '${target}': ${reasonOf(info.failure)}`,
          cause: info.failure,
          fix: `Check the permissions on '${target}' and its parent directory.`,
        }),
      };
    }

    if (info.success.type !== 'Directory') {
      return {
        kind: 'unusable',
        failure: doctorError({
          code: 'doctor.not-file',
          path: target,
          operation: 'stat',
          problem: `installed path '${target}' is a ${info.success.type.toLowerCase()}, not a directory`,
          fix: `Move '${target}' out of the way and re-run doctor.`,
        }),
      };
    }

    const listed = yield* listTreeFiles(fs, path, target);

    if (listed === undefined) {
      return {
        kind: 'unusable',
        failure: doctorError({
          code: 'doctor.read',
          path: target,
          operation: 'readDirectory',
          problem: `cannot read '${target}' or one of its subdirectories`,
          fix: `Make '${target}' readable, or remove it and re-run doctor.`,
        }),
      };
    }

    const names = listed;
    const files: Record<string, string> = {};
    const failures: Record<string, DoctorError> = {};

    for (const entry of names) {
      const file = path.join(target, entry);
      const read = yield* fs.readFileString(file).pipe(Effect.result);

      if (Result.isSuccess(read)) {
        files[entry] = read.success;
      } else {
        failures[entry] = doctorError({
          code: 'doctor.read',
          path: file,
          operation: 'readFile',
          problem: `cannot read '${file}': ${reasonOf(read.failure)}`,
          cause: read.failure,
          fix: `Make '${file}' readable, or re-run doctor to replace it.`,
        });
      }
    }

    return { kind: 'directory', names, files, failures };
  });

/** An installed single file, described without following symbolic links. */
const InstalledFileSchema = Schema.Union([
  Schema.Struct({ kind: Schema.tag('absent') }),
  Schema.Struct({ kind: Schema.tag('symlink'), link: Schema.String }),
  Schema.Struct({ kind: Schema.tag('file'), text: Schema.String }),
  Schema.Struct({ kind: Schema.tag('unreadable'), failure: Schema.instanceOf(DoctorError) }),
  Schema.Struct({ kind: Schema.tag('unusable'), failure: Schema.instanceOf(DoctorError) }),
]).pipe(Schema.toTaggedUnion('kind'));

type InstalledFile = typeof InstalledFileSchema.Type;

/** Read an installed file without following a symbolic link. */
const readInstalledFile = (
  fs: FileSystem.FileSystem,
  target: string,
): Effect.Effect<InstalledFile> =>
  Effect.gen(function* () {
    const link = yield* fs.readLink(target).pipe(Effect.result);

    if (Result.isSuccess(link)) return { kind: 'symlink', link: link.success };

    const info = yield* fs.stat(target).pipe(Effect.result);

    if (Result.isFailure(info)) {
      if (isNotFound(info.failure)) return { kind: 'absent' };

      return {
        kind: 'unusable',
        failure: doctorError({
          code: 'doctor.read',
          path: target,
          operation: 'stat',
          problem: `cannot stat '${target}': ${reasonOf(info.failure)}`,
          cause: info.failure,
          fix: `Check the permissions on '${target}' and its parent directory.`,
        }),
      };
    }

    if (info.success.type !== 'File') {
      return {
        kind: 'unusable',
        failure: doctorError({
          code: 'doctor.not-file',
          path: target,
          operation: 'stat',
          problem: `installed path '${target}' is a ${info.success.type.toLowerCase()}, not a file`,
          fix: `Move '${target}' out of the way and re-run doctor.`,
        }),
      };
    }

    const read = yield* fs.readFileString(target).pipe(Effect.result);

    if (Result.isFailure(read)) {
      return {
        kind: 'unreadable',
        failure: doctorError({
          code: 'doctor.read',
          path: target,
          operation: 'readFile',
          problem: `cannot read '${target}': ${reasonOf(read.failure)}`,
          cause: read.failure,
          fix: `Make '${target}' readable, or re-run doctor to replace it.`,
        }),
      };
    }

    return { kind: 'file', text: read.success };
  });

/** Failure when an install directory exists but is not a directory. */
const installDirFailure = (
  fs: FileSystem.FileSystem,
  dir: string,
): Effect.Effect<DoctorError | undefined> =>
  Effect.gen(function* () {
    const info = yield* fs.stat(dir).pipe(Effect.result);

    if (Result.isFailure(info)) {
      if (isNotFound(info.failure)) return undefined;

      return doctorError({
        code: 'doctor.read',
        path: dir,
        operation: 'stat',
        problem: `cannot stat '${dir}': ${reasonOf(info.failure)}`,
        cause: info.failure,
        fix: `Check the permissions on '${dir}' and its parent directory.`,
      });
    }

    if (info.success.type === 'Directory') return undefined;

    return doctorError({
      code: 'doctor.create',
      path: dir,
      operation: 'makeDirectory',
      problem: `cannot create '${dir}': a ${info.success.type.toLowerCase()} is in the way`,
      fix: `Remove '${dir}' and re-run doctor.`,
    });
  });

/** Writes left in the target directory, named uniquely per process and call. */
let tempWriteCounter = 0;

/** Write one file atomically: a sibling temp file, then `rename`. */
const writeAtomically = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  target: string,
  text: string,
): Effect.Effect<void, DoctorError> => {
  const temp = path.join(
    path.dirname(target),
    `.${path.basename(target)}.doctor-${process.pid}-${tempWriteCounter}`,
  );

  tempWriteCounter += 1;

  const cleanup = fs
    .remove(temp, { force: true })
    .pipe(Effect.ignore({ log: 'Warn', message: 'doctor: cannot remove temporary file' }));

  return Effect.gen(function* () {
    const wrote = yield* fs.writeFileString(temp, text).pipe(Effect.result);

    if (Result.isFailure(wrote)) {
      yield* cleanup;

      return yield* Effect.fail(
        doctorError({
          code: 'doctor.write',
          path: temp,
          operation: 'writeFile',
          problem: `cannot write '${temp}': ${reasonOf(wrote.failure)}`,
          cause: wrote.failure,
          fix: `Check the permissions on '${path.dirname(target)}'.`,
        }),
      );
    }

    const renamed = yield* fs.rename(temp, target).pipe(Effect.result);

    if (Result.isFailure(renamed)) {
      yield* cleanup;

      return yield* Effect.fail(
        doctorError({
          code: 'doctor.write',
          path: target,
          operation: 'rename',
          problem: `cannot replace '${target}': ${reasonOf(renamed.failure)}`,
          cause: renamed.failure,
          fix: `Remove '${target}' or its parent entry and re-run doctor.`,
        }),
      );
    }
  });
};

/** Outcome fields every branch shares. */
interface InstallIdentity {
  readonly kind: ArtifactKind;
  readonly name: string;
  readonly source: string;
  readonly target: string;
  readonly state: ArtifactState;
}

/** Build a `blocked` payload, keeping the coded failure. */
const blocked = (identity: InstallIdentity, failure: DoctorError): PayloadInstall => ({
  ...identity,
  status: 'blocked',
  detail: failure.problem,
  failure,
});

/** A payload being filled in, so absent optional fields stay absent. */
interface MutablePayloadInstall {
  kind: ArtifactKind;
  name: string;
  status: PayloadStatusValue;
  state: ArtifactState;
  source: string;
  target: string;
  detail?: string;
  extras?: ReadonlyArray<string>;
  failure?: DoctorError;
}

/** Build one outcome, keeping a coded failure and extra files when they apply. */
const settled = (
  identity: InstallIdentity,
  status: PayloadStatusValue,
  detail: string,
  options: {
    readonly failure?: DoctorError | undefined;
    readonly extras?: ReadonlyArray<string> | undefined;
  } = {},
): PayloadInstall => {
  const built: MutablePayloadInstall = { ...identity, status, detail };

  if (options.failure !== undefined) built.failure = options.failure;

  if (options.extras !== undefined && options.extras.length > 0) built.extras = options.extras;

  return built;
};

/** Name the installed files doctor does not own, which it leaves untouched. */
const extrasNote = (extras: ReadonlyArray<string>): string =>
  extras.length === 0 ? '' : `; kept extra files the package does not ship: ${extras.join(', ')}`;

/** How the installed tree differs from the payload, if it does. */
interface TreeDifference {
  readonly drift?: string;
  readonly failure?: DoctorError;
  readonly extras: ReadonlyArray<string>;
  readonly missing: ReadonlyArray<string>;
}

/**
 * Compare the payload against the installed tree, naming the exact difference.
 * Only files the package ships count as drift: extras are user data.
 */
const compareTree = (
  expected: PayloadFiles,
  installed: {
    readonly names: ReadonlyArray<string>;
    readonly files: Readonly<Record<string, string>>;
    readonly failures: Readonly<Record<string, DoctorError>>;
  },
): TreeDifference => {
  const want = Object.keys(expected).toSorted();
  const extras = installed.names.filter((entry) => !want.includes(entry));
  const missing = want.filter((entry) => !installed.names.includes(entry));

  if (missing.length > 0) {
    return { drift: `installed copy is missing: ${missing.join(', ')}`, extras, missing };
  }

  const unreadable = want
    .map((entry) => installed.failures[entry])
    .find((entry) => entry !== undefined);

  if (unreadable !== undefined) {
    return { drift: unreadable.problem, failure: unreadable, extras, missing };
  }

  const differing = want.find((entry) => expected[entry] !== installed.files[entry]);

  if (differing !== undefined) {
    return { drift: `'${differing}' differs from the package`, extras, missing };
  }

  return { extras, missing };
};

/** Coded refusal for a symlinked tree: doctor never writes through a link. */
const treeSymlinkFailure = (target: string, link: string): DoctorError =>
  doctorError({
    code: 'doctor.symlink',
    path: target,
    operation: 'rename',
    problem: `installed payload '${target}' is a symbolic link to '${link}'; doctor will not write through it`,
    fix: `Remove the symlink '${target}' and re-run doctor.`,
  });

/** Create a directory and its parents, naming what is in the way on failure. */
const ensureDirectory = (
  fs: FileSystem.FileSystem,
  dir: string,
  blocker: 'file' | 'entry' = 'file',
): Effect.Effect<void, DoctorError> =>
  fs.makeDirectory(dir, { recursive: true }).pipe(
    Effect.mapError((cause) =>
      doctorError({
        code: 'doctor.create',
        path: dir,
        operation: 'makeDirectory',
        problem: `cannot create '${dir}': ${reasonOf(cause)}`,
        cause,
        fix: `Remove the ${blocker} at '${dir}' (or fix its permissions) and re-run doctor.`,
      }),
    ),
  );

/** Write every packaged file of a tree, naming what was already written on failure. */
const writeTree = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  target: string,
  files: PayloadFiles,
): Effect.Effect<void, DoctorError> =>
  Effect.gen(function* () {
    yield* ensureDirectory(fs, path.dirname(target));
    yield* ensureDirectory(fs, target, 'entry');
    const written: Array<string> = [];

    for (const [name, text] of Object.entries(files)) {
      const file = path.join(target, name);
      // Nested files (`references/notes.md`) need their directory first.
      yield* ensureDirectory(fs, path.dirname(file));
      yield* writeAtomically(fs, path, file, text).pipe(
        Effect.mapError((failure) =>
          doctorError({
            code: failure.code,
            path: failure.path,
            operation: failure.operation,
            problem: `${failure.problem} (already wrote: ${written.join(', ') || 'none'})`,
            cause: failure.cause,
            fix: failure.fix,
          }),
        ),
      );
      written.push(name);
    }
  });

/** A manifest entry on disk, measured against its packaged bytes. */
type Observed = Data.TaggedEnum<{
  Absent: {
    readonly detail: string;
    readonly installed: string;
    readonly write: Effect.Effect<void, DoctorError>;
  };
  Current: { readonly detail: string; readonly extras: ReadonlyArray<string> | undefined };
  Differs: {
    readonly status: 'stale' | 'mismatched';
    readonly detail: string;
    readonly repaired: string;
    readonly failure: DoctorError | undefined;
    readonly extras: ReadonlyArray<string> | undefined;
    readonly write: Effect.Effect<void, DoctorError>;
  };
  /** Doctor cannot read or write it safely. */
  Blocked: { readonly failure: DoctorError };
}>;

const Observed = Data.taggedEnum<Observed>();

/** Read an installed tree and compare it with the packaged files. */
const observeTree = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  target: string,
  packaged: ResolvedPayload,
): Effect.Effect<Observed> =>
  Effect.gen(function* () {
    const dirFailure = yield* installDirFailure(fs, path.dirname(target));

    if (dirFailure !== undefined) return Observed.Blocked({ failure: dirFailure });
    const write = writeTree(fs, path, target, packaged.files);
    const names = Object.keys(packaged.files).join(', ');

    return Match.value(yield* readInstalledTree(fs, path, target)).pipe(
      Match.discriminatorsExhaustive('kind')({
        absent: () =>
          Observed.Absent({
            detail: `not installed at '${target}'`,
            installed: `installed ${names}`,
            write,
          }),
        symlink: (copy) => Observed.Blocked({ failure: treeSymlinkFailure(target, copy.link) }),
        unusable: (copy) => Observed.Blocked({ failure: copy.failure }),
        directory: (copy) => {
          const difference = compareTree(packaged.files, copy);
          const extras = extrasNote(difference.extras);

          if (difference.drift === undefined) {
            return Observed.Current({ detail: `up to date${extras}`, extras: difference.extras });
          }

          return Observed.Differs({
            status: difference.missing.length > 0 ? 'mismatched' : 'stale',
            detail: `${difference.drift}${extras}`,
            repaired: `rewrote ${names} (${difference.drift})${extras}`,
            failure: difference.failure,
            extras: difference.extras,
            write,
          });
        },
      }),
    );
  });

/** Validate a packaged single file, then read its installed copy and compare. */
const observeFile = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  target: string,
  entry: ArtifactEntry,
  packaged: ResolvedPayload,
  validate: DoctorOptions['validate'],
): Effect.Effect<Observed> =>
  Effect.gen(function* () {
    const wanted = Object.values(packaged.files)[0];

    if (wanted === undefined) {
      return Observed.Blocked({
        failure: doctorError({
          code: 'doctor.payload',
          path: packaged.source,
          operation: 'readFile',
          problem: `packaged ${entry.kind} '${entry.name}' carries no bytes`,
          fix: `Restore the packaged ${entry.kind} and reinstall the owning package.`,
        }),
      });
    }

    const problem = validate?.(entry, wanted);

    if (problem !== undefined) {
      return Observed.Blocked({
        failure: doctorError({
          code: 'doctor.invalid',
          path: packaged.source,
          operation: 'validate',
          problem: `packaged ${entry.kind} '${entry.name}' ${problem}`,
          fix: `Fix '${packaged.source}', then re-run doctor.`,
        }),
      });
    }

    const dirFailure = yield* installDirFailure(fs, path.dirname(target));

    if (dirFailure !== undefined) return Observed.Blocked({ failure: dirFailure });
    const installed = yield* readInstalledFile(fs, target);

    if (installed.kind === 'file' && installed.text === wanted) {
      return Observed.Current({ detail: 'up to date', extras: undefined });
    }

    const write = ensureDirectory(fs, path.dirname(target)).pipe(
      Effect.andThen(writeAtomically(fs, path, target, wanted)),
    );

    const name = path.basename(target);

    const differs = (detail: string, repaired: string, failure?: DoctorError) =>
      Observed.Differs({ status: 'stale', detail, repaired, failure, extras: undefined, write });

    return Match.value(installed).pipe(
      Match.discriminatorsExhaustive('kind')({
        absent: () => Observed.Absent({ detail: 'not installed', installed: 'installed', write }),
        file: () =>
          differs(`'${name}' differs from the package`, `'${name}' differed from the package`),
        symlink: (copy) =>
          differs(
            `installed copy is a symbolic link to '${copy.link}'; doctor will replace the link`,
            `replaced the symbolic link to '${copy.link}'`,
          ),
        unreadable: (copy) =>
          differs(
            copy.failure.problem,
            `replaced the unreadable copy (${copy.failure.problem})`,
            copy.failure,
          ),
        unusable: (copy) => Observed.Blocked({ failure: copy.failure }),
      }),
    );
  });

/** True unless the installed copy hashes to one of the hashes montflow recorded for it. */
const isEdited = (
  root: string,
  target: string,
  kind: ArtifactKind,
  recordedHashes: ReadonlyArray<string>,
): Effect.Effect<boolean, never, DoctorServices> =>
  hashArtifact(root, target, ARTIFACT_FORMS[kind]).pipe(
    Effect.map((hash) => !recordedHashes.includes(hash)),
    Effect.orElseSucceed(() => true),
  );

/** What every entry of one run is judged against. */
interface EntryRun {
  readonly check: boolean;
  readonly lock: Lock | undefined;
  /** Skill names the repo owns: `skills.eject`. */
  readonly eject: ReadonlyArray<string>;
  readonly validate: DoctorOptions['validate'];
}

/** One manifest entry's outcome, and whether the lock records its hash. */
interface EntryOutcome {
  readonly install: PayloadInstall;
  readonly record: boolean;
}

/**
 * Classify one manifest entry and, unless checking, act on it.
 *
 * | on disk          | lock                 | state   | check            | repair           |
 * | ---------------- | -------------------- | ------- | ---------------- | ---------------- |
 * | absent           | any                  | managed | missing          | install          |
 * | equal to package | any                  | managed | ok               | record its hash  |
 * | differs          | hash matches         | managed | stale/mismatched | update           |
 * | differs          | hash differs or none | edited  | stale/mismatched | overwrite        |
 * | differs, ejected | any                  | either  | ok               | keep, lock as is |
 * | unsafe to touch  | any                  | managed | blocked          | blocked          |
 */
const doctorEntry = (
  root: string,
  entry: ArtifactEntry,
  packaged: ResolvedPayload,
  run: EntryRun,
): Effect.Effect<EntryOutcome, never, DoctorServices> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const target = path.join(root, entry.target);

    const observed =
      ARTIFACT_FORMS[entry.kind] === 'tree'
        ? yield* observeTree(fs, path, target, packaged)
        : yield* observeFile(fs, path, target, entry, packaged, run.validate);

    const differs = Observed.$is('Differs')(observed);

    const recorded = run.lock?.artifacts[entry.target];

    const edited =
      differs &&
      (yield* isEdited(
        root,
        entry.target,
        entry.kind,
        recorded === undefined ? [] : [recorded.hash],
      ));

    const kept = differs && entry.kind === 'skill' && run.eject.includes(entry.name);
    const healthy = run.check ? 'ok' : 'present';

    const identity: InstallIdentity = {
      kind: entry.kind,
      name: entry.name,
      source: packaged.source,
      target,
      state: edited ? 'edited' : 'managed',
    };

    const write = (
      effect: Effect.Effect<void, DoctorError>,
      status: 'installed' | 'repaired',
      detail: string,
    ): Effect.Effect<PayloadInstall> =>
      effect.pipe(
        Effect.as(settled(identity, status, detail)),
        Effect.catch((failure) => Effect.succeed(blocked(identity, failure))),
      );

    const install = yield* Observed.$match(observed, {
      Blocked: ({ failure }) => Effect.succeed(blocked(identity, failure)),
      Absent: (copy) =>
        run.check
          ? Effect.succeed(settled(identity, 'missing', copy.detail))
          : write(copy.write, 'installed', copy.installed),
      Current: (copy) =>
        Effect.succeed(settled(identity, healthy, copy.detail, { extras: copy.extras })),
      Differs: (copy) => {
        if (kept) {
          return Effect.succeed(
            settled(
              identity,
              healthy,
              `ejected in config.json; kept the local copy (${copy.detail})`,
            ),
          );
        }

        if (!run.check) {
          return write(
            copy.write,
            'repaired',
            edited ? `overwrote local edits: ${copy.repaired}` : copy.repaired,
          );
        }

        return Effect.succeed(
          settled(identity, copy.status, edited ? `edited locally: ${copy.detail}` : copy.detail, {
            failure: copy.failure,
            extras: copy.extras,
          }),
        );
      },
    });

    return { install, record: !run.check && install.status !== 'blocked' && !kept };
  });

/** The name a store path carries: its basename, minus a file kind's extension. */
const artifactName = (kind: ArtifactKind, key: string): string => {
  const base = key.split('/').at(-1) ?? key;
  const extension = FILE_EXTENSION[kind];

  return extension !== undefined && base.endsWith(extension)
    ? base.slice(0, -extension.length)
    : base;
};

/**
 * A copy doctor may retire: a lock entry nothing wants any more, or a
 * tombstoned artifact the lock does not name (a copy installed before the
 * lock, or a lock that was lost or rewritten).
 */
interface OrphanCandidate {
  /** The artifact's repo-relative path, which is its lock key. */
  readonly key: string;
  readonly kind: ArtifactKind;
  /** Hashes that prove a copy is montflow's unedited bytes: the lock's, the tombstone's, or both. */
  readonly recordedHashes: ReadonlyArray<string>;
  /** Why nothing wants it, shown in the report. */
  readonly reason: string;
  /** Where the evidence came from, shown in the report. */
  readonly source: string;
  /** True when the lock names it, so retiring it drops the lock entry. */
  readonly inLock: boolean;
}

/**
 * Every copy this run may retire: the lock entries the caller retires or this
 * package no longer wants, then each tombstone the lock does not name. A
 * tombstone never claims a lock entry another package owns.
 */
const orphanCandidates = (
  manifest: ArtifactManifest,
  lock: Lock | undefined,
  wanted: ReadonlySet<string>,
  callerReasons: ReadonlyMap<string, string>,
  manifestSource: string,
): ReadonlyArray<OrphanCandidate> => {
  const shipped = new Set(manifest.artifacts.map((entry) => entry.target));
  const recorded = lock?.artifacts ?? {};

  const tombstones = new Map(
    manifest.retired.map((entry) => [
      expectedTarget(entry.kind, entry.name),
      { ...entry, reason: `retired by ${manifest.package} in ${entry.since}` },
    ]),
  );

  const fromLock = Object.entries(recorded).flatMap(([key, entry]): Array<OrphanCandidate> => {
    const own = entry.package === manifest.package;
    const tombstone = own ? tombstones.get(key) : undefined;

    const reason =
      callerReasons.get(key) ??
      (own && !wanted.has(key)
        ? shipped.has(key)
          ? 'pack disabled in config.json'
          : (tombstone?.reason ?? `no longer shipped by ${manifest.package}`)
        : undefined);

    if (reason === undefined) return [];

    return [
      {
        key,
        kind: entry.kind,
        recordedHashes: tombstone === undefined ? [entry.hash] : [entry.hash, tombstone.hash],
        reason,
        source: LOCK_FILE,
        inLock: true,
      },
    ];
  });

  const unlocked = [...tombstones].flatMap(([key, tombstone]): Array<OrphanCandidate> =>
    recorded[key] !== undefined
      ? []
      : [
          {
            key,
            kind: tombstone.kind,
            recordedHashes: [tombstone.hash],
            reason: tombstone.reason,
            source: manifestSource,
            inLock: false,
          },
        ],
  );

  return [...fromLock, ...unlocked];
};

/** An orphan candidate as found on disk. */
type Orphan = Data.TaggedEnum<{ Gone: {}; Unedited: {}; Edited: {} }>;

const Orphan = Data.taggedEnum<Orphan>();

/** One orphan's outcome, and whether its lock entry goes. */
interface OrphanOutcome {
  readonly key: string;
  readonly install: PayloadInstall;
  readonly drop: boolean;
}

/**
 * Report or remove one copy nothing wants any more. Unedited means the copy
 * hashes to one of the candidate's recorded hashes.
 *
 * | on disk           | check              | repair                         |
 * | ----------------- | ------------------ | ------------------------------ |
 * | gone, in lock     | stale              | drop the lock entry            |
 * | gone, not in lock | no row             | no row                         |
 * | unedited          | stale              | delete it, drop the lock entry |
 * | edited            | ok, with a warning | keep it and any lock entry     |
 */
const retireEntry = (
  root: string,
  candidate: OrphanCandidate,
  check: boolean,
): Effect.Effect<OrphanOutcome | undefined, never, DoctorServices> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { key, kind, reason } = candidate;
    const target = path.join(root, key);

    const identity: InstallIdentity = {
      kind,
      name: artifactName(kind, key),
      source: candidate.source,
      target,
      state: 'orphan',
    };

    const present = yield* fs.exists(target).pipe(Effect.orElseSucceed(() => true));

    const orphan = !present
      ? Orphan.Gone()
      : (yield* isEdited(root, key, kind, candidate.recordedHashes))
        ? Orphan.Edited()
        : Orphan.Unedited();

    const outcome = (install: PayloadInstall, drop: boolean): OrphanOutcome => ({
      key,
      install,
      drop,
    });

    return yield* Orphan.$match(orphan, {
      Gone: () =>
        Effect.succeed(
          !candidate.inLock
            ? undefined
            : check
              ? outcome(settled(identity, 'stale', `${reason}; already deleted`), false)
              : outcome(settled(identity, 'removed', `${reason}; dropped its lock entry`), true),
        ),
      Edited: () =>
        Effect.succeed(
          outcome(
            settled(
              identity,
              check ? 'ok' : 'present',
              `${reason}, but edited locally: kept. Move it to your own artifact or delete it`,
            ),
            false,
          ),
        ),
      Unedited: () =>
        check
          ? Effect.succeed(
              outcome(settled(identity, 'stale', `${reason}; doctor deletes it`), false),
            )
          : fs.remove(target, { recursive: true }).pipe(
              Effect.as(
                outcome(settled(identity, 'removed', `deleted: ${reason}`), candidate.inLock),
              ),
              Effect.catch((cause) =>
                Effect.succeed(
                  outcome(
                    blocked(
                      identity,
                      doctorError({
                        code: 'doctor.write',
                        path: target,
                        operation: 'remove',
                        problem: `cannot delete '${target}': ${reasonOf(cause)}`,
                        cause,
                        fix: `Delete '${target}' by hand, then re-run doctor.`,
                      }),
                    ),
                    false,
                  ),
                ),
              ),
            ),
    });
  });

/**
 * Entries of the package's stores that neither the lock nor the manifest
 * names, as a shipped or a retired artifact. A store's extension directory is
 * the repo's, never an entry.
 */
const userArtifacts = (
  root: string,
  manifest: ArtifactManifest,
  lock: Lock | undefined,
  check: boolean,
): Effect.Effect<ReadonlyArray<PayloadInstall>, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const owned = new Set([
      ...manifest.artifacts.map((entry) => entry.target),
      ...manifest.retired.map((entry) => expectedTarget(entry.kind, entry.name)),
      ...Object.keys(lock?.artifacts ?? {}),
    ]);

    const kinds = [...new Set(manifest.artifacts.map((entry) => entry.kind))];

    const found = yield* Effect.forEach(kinds, (kind) =>
      fs.readDirectory(path.join(root, INSTALL_ROOT[kind])).pipe(
        Effect.orElseSucceed((): ReadonlyArray<string> => []),
        Effect.map((names) =>
          names
            .filter((name) => !name.startsWith('.') && name !== EXTENSION_STORE[kind])
            .toSorted()
            .map((name) => `${INSTALL_ROOT[kind]}/${name}`)
            .filter((key) => !owned.has(key))
            .map((key) =>
              settled(
                {
                  kind,
                  name: artifactName(kind, key),
                  source: 'workspace',
                  target: path.join(root, key),
                  state: 'user',
                },
                check ? 'ok' : 'present',
                'not installed by montflow; never touched',
              ),
            ),
        ),
      ),
    );

    return found.flat();
  });

/**
 * Write the lock once: the hash of every entry this run installed or
 * verified, orphans dropped, every other owner's entries untouched.
 * @returns the failure to report, or undefined when the lock is current
 */
const recordLock = (
  root: string,
  lock: Lock | undefined,
  owner: string,
  recorded: ReadonlyArray<ArtifactEntry>,
  dropped: ReadonlySet<string>,
): Effect.Effect<DoctorError | undefined, never, DoctorServices> =>
  Effect.gen(function* () {
    const path = yield* Path.Path;

    const hashed = yield* Effect.forEach(recorded, (entry) =>
      hashArtifact(root, entry.target, ARTIFACT_FORMS[entry.kind]).pipe(
        Effect.map((hash) => [[entry.target, { kind: entry.kind, package: owner, hash }] as const]),
        Effect.orElseSucceed(() => []),
      ),
    );

    const next: Lock = {
      montflow: MONTFLOW_VERSION,
      artifacts: Object.fromEntries([
        ...Object.entries(lock?.artifacts ?? {}).filter(([key]) => !dropped.has(key)),
        ...hashed.flat(),
      ]),
    };

    if (Equal.equals(lock, next)) return undefined;

    return yield* writeLock(root, next).pipe(
      Effect.as(undefined),
      Effect.catch((error) =>
        Effect.succeed(
          doctorError({
            code: 'doctor.write',
            path: path.join(root, LOCK_FILE),
            operation: 'writeLock',
            problem: `cannot write ${error.message}`,
            cause: error,
            fix: `Check the permissions on '${path.join(root, path.dirname(LOCK_FILE))}' and re-run doctor.`,
          }),
        ),
      ),
    );
  });

/** An empty payload list, shared so a blocked manifest needs no type assertion. */
export const EMPTY_PAYLOADS: ReadonlyArray<PayloadInstall> = [];

/** Statuses that are not usable until doctor repairs them. */
export const unhealthyStatus = (status: PayloadStatusValue): boolean =>
  status === 'missing' || status === 'stale' || status === 'mismatched' || status === 'blocked';

/** True when a plain repair run can clear the status. */
export const repairableStatus = (status: PayloadStatusValue): boolean =>
  status === 'missing' || status === 'stale' || status === 'mismatched';

/** The records every payload package's `mf <domain> doctor` prints: one per artifact. */
export const PAYLOAD_DOCTOR_OUTPUT = defineOutput({
  kind: {
    type: 'string',
    description: 'Artifact kind: skill, profile, prompt, principle, playbook, or trait.',
  },
  name: { type: 'string', description: 'Artifact name.' },
  status: {
    type: 'string',
    description:
      'ok, missing, stale, mismatched, or blocked with --check; present, installed, repaired, removed, or blocked otherwise.',
  },
  state: {
    type: 'string',
    description:
      'managed (unedited montflow copy), edited, orphan (no longer shipped or selected), or user (not installed by montflow; never touched).',
  },
  detail: { type: 'string', description: 'What differed or what doctor did.' },
  target: { type: 'string', description: 'Where the artifact lives in the workspace.' },
  source: { type: 'string', description: 'Where the payload came from.', verbose: true },
});

/**
 * One record per payload and orphan, then one per user artifact.
 * @param result - a doctor run, or a package's view of one
 * @returns the records, in report order
 */
export const payloadDoctorRows = (
  result: Pick<PayloadDoctorResult, 'payloads' | 'user'>,
): ReadonlyArray<Row<typeof PAYLOAD_DOCTOR_OUTPUT>> =>
  [...result.payloads, ...result.user].map((payload) => ({
    kind: payload.kind ?? '',
    name: payload.name,
    status: payload.status,
    state: payload.state ?? '',
    detail: payload.detail ?? '',
    target: payload.target,
    source: payload.source,
  }));

/** One line per payload, with the mark the CLI prints. An edited orphan doctor kept is a warning. */
export const payloadLine = (payload: PayloadInstall): string => {
  const warning =
    payload.state === 'orphan' && (payload.status === 'ok' || payload.status === 'present');

  const mark = warning
    ? '!'
    : !unhealthyStatus(payload.status)
      ? '\u2713'
      : repairableStatus(payload.status)
        ? '+'
        : '\u2717';

  const note =
    payload.status === 'ok' || payload.status === 'present'
      ? (payload.detail ?? 'up to date')
      : payload.status === 'repaired' || payload.status === 'installed'
        ? (payload.detail ?? payload.status)
        : payload.status === 'blocked'
          ? `blocked [${payload.failure?.code ?? 'doctor.blocked'}]: ${payload.detail ?? ''}`
          : (payload.detail ?? payload.status);

  const state = payload.state === undefined ? '' : ` (${payload.state})`;
  const origin = payload.source === 'embedded in this build' ? ' [embedded]' : '';

  return `${mark} ${payload.name}${state}: ${note}${origin} \u2192 ${payload.target}`;
};

/** One line per store listing the user artifacts doctor leaves alone. */
const userLines = (user: ReadonlyArray<PayloadInstall>): ReadonlyArray<string> =>
  ARTIFACT_KINDS.flatMap((kind) => {
    const names = user.flatMap((payload) => (payload.kind === kind ? [payload.name] : []));

    return names.length === 0
      ? []
      : [
          `\u2713 ${names.join(', ')} (user): not installed by montflow; never touched \u2192 ${INSTALL_ROOT[kind]}`,
        ];
  });

/** The whole report: summary, one line per payload, and the repair line. */
export const payloadDoctorMessage = (
  result: Omit<PayloadDoctorResult, 'message'>,
  invocation: string,
): string => {
  const lines = [...result.payloads.map(payloadLine), ...userLines(result.user)];

  const runFailures = [
    { label: 'payload manifest', failure: result.manifestFailure },
    { label: 'montflow config', failure: result.configFailure },
  ].flatMap(({ label, failure }) => (failure === undefined ? [] : [{ label, failure }]));

  const update =
    result.montflowUpdate === undefined
      ? []
      : [`+ montflow updated ${result.montflowUpdate.from} \u2192 ${result.montflowUpdate.to}`];

  if (result.healthy) {
    return result.status === 'installed'
      ? [`+ ${result.subject} installed or repaired.`, ...update, ...lines].join('\n')
      : [`\u2713 ${result.subject} are installed and up to date.`, ...update, ...lines].join('\n');
  }

  const repairable =
    update.length > 0 || result.payloads.some((payload) => repairableStatus(payload.status));

  const fixes = result.payloads.flatMap((payload) =>
    payload.status === 'blocked' && payload.failure?.fix !== undefined
      ? [`Fix: ${payload.failure.fix}`]
      : [],
  );

  return [
    `\u2717 ${result.subject} are not usable.`,
    ...runFailures.map(
      ({ label, failure }) => `\u2717 ${label}: blocked [${failure.code}]: ${failure.problem}`,
    ),
    ...update,
    ...lines,
    ...runFailures.flatMap(({ failure }) =>
      failure.fix === undefined ? [] : [`Fix: ${failure.fix}`],
    ),
    ...fixes,
    ...(repairable ? [`Run: ${invocation}`] : []),
  ].join('\n');
};

/**
 * Check every manifest entry under `root` against the lock, repairing unless
 * `check` is set, then retire this package's orphans and retired copies and
 * report the user's artifacts. One blocked payload never aborts the rest of
 * the run, and repair writes the lock once, at the end.
 * @param root - workspace root that owns the install directories
 * @param loaded - the package's validated manifest
 * @param options - mode, package root, caller name, and optional validator
 * @returns one outcome per entry and orphan plus the aggregate status and report
 */
export const runPayloadDoctor = (
  root: string,
  loaded: LoadedManifest,
  options: DoctorOptions,
): Effect.Effect<PayloadDoctorResult> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const check = options.check === true;
    const invocation = options.invocation ?? 'doctor';
    const subject = options.subject ?? 'payloads';
    const packageName = loaded.ok ? loaded.manifest.package : '@montflow/package';
    const manifestPath = path.join(options.packageRoot, 'artifacts.json');

    const blockedRun = (
      failure: Pick<PayloadDoctorResult, 'manifestFailure' | 'configFailure'>,
    ): PayloadDoctorResult => {
      const result = {
        status: 'drifted' as const,
        healthy: false,
        root,
        package: packageName,
        subject,
        payloads: EMPTY_PAYLOADS,
        skills: EMPTY_PAYLOADS,
        profiles: EMPTY_PAYLOADS,
        prompts: EMPTY_PAYLOADS,
        principles: EMPTY_PAYLOADS,
        playbooks: EMPTY_PAYLOADS,
        user: EMPTY_PAYLOADS,
        ...failure,
      };

      return { ...result, message: payloadDoctorMessage(result, invocation) };
    };

    if (!loaded.ok) {
      return blockedRun({
        manifestFailure: doctorError({
          code: 'doctor.manifest-missing',
          path: manifestPath,
          operation: 'loadManifest',
          problem: `payload manifest is not usable: ${loaded.problem}`,
          fix: `Reinstall ${packageName}, then run \`${invocation}\`.`,
        }),
      });
    }

    const read = yield* Effect.all([readConfig(root), readLock(root)]).pipe(Effect.result);

    if (Result.isFailure(read)) {
      return blockedRun({
        configFailure: doctorError({
          code: 'doctor.config',
          path: path.join(root, read.failure.file),
          operation: 'decode',
          problem: read.failure.message,
          cause: read.failure,
          fix: `Fix '${read.failure.file}', then run \`${invocation}\`.`,
        }),
      });
    }

    const [config, lock] = read.success;
    const manifest = loaded.manifest;

    const selected = manifest.artifacts.filter(
      ({ pack }) => pack === undefined || options.packEnabled?.(config, pack) === true,
    );

    const run: EntryRun = {
      check,
      lock,
      eject: config.skills?.eject ?? [],
      validate: options.validate,
    };

    const user = yield* userArtifacts(root, manifest, lock, check);

    const entries = yield* Effect.forEach(selected, (entry) =>
      Effect.gen(function* () {
        const packaged = yield* resolvePayload(
          fs,
          path,
          options.packageRoot,
          entry,
          options.embedded,
        );

        if (packaged !== undefined) return yield* doctorEntry(root, entry, packaged, run);
        const source = path.join(options.packageRoot, entry.source);

        const install = blocked(
          {
            kind: entry.kind,
            name: entry.name,
            source,
            target: path.join(root, entry.target),
            state: 'managed',
          },
          doctorError({
            code: 'doctor.payload',
            path: source,
            operation: 'readFile',
            problem: `packaged ${entry.kind} '${entry.name}' is missing at '${source}' and is not embedded in this build.`,
            fix: `Reinstall ${packageName}, then run \`${invocation}\`.`,
          }),
        );

        return { install, record: false };
      }),
    );

    const retired = options.retire === undefined ? [] : yield* options.retire({ config, lock });

    const candidates = orphanCandidates(
      manifest,
      lock,
      new Set(selected.map((entry) => entry.target)),
      new Map(retired.map((artifact) => [artifact.path, artifact.reason])),
      manifestPath,
    );

    const orphans = (yield* Effect.forEach(candidates, (candidate) =>
      retireEntry(root, candidate, check),
    )).filter((orphan) => orphan !== undefined);

    const configFailure = check
      ? undefined
      : yield* recordLock(
          root,
          lock,
          manifest.package,
          selected.filter((_, index) => entries[index]?.record === true),
          new Set(orphans.flatMap((orphan) => (orphan.drop ? [orphan.key] : []))),
        );

    const montflowUpdate =
      lock === undefined || lock.montflow === MONTFLOW_VERSION
        ? undefined
        : { from: lock.montflow, to: MONTFLOW_VERSION };

    const payloads = [
      ...entries.map((entry) => entry.install),
      ...orphans.map((orphan) => orphan.install),
    ];

    const unhealthy =
      payloads.some((payload) => unhealthyStatus(payload.status)) ||
      (check && montflowUpdate !== undefined) ||
      configFailure !== undefined;

    const wrote =
      montflowUpdate !== undefined ||
      payloads.some(
        (payload) =>
          payload.status === 'installed' ||
          payload.status === 'repaired' ||
          payload.status === 'removed',
      );

    const status: PayloadDoctorResult['status'] = unhealthy
      ? 'drifted'
      : wrote
        ? 'installed'
        : check
          ? 'ok'
          : 'present';

    const result = {
      status,
      healthy: !unhealthy,
      root,
      package: manifest.package,
      subject,
      payloads,
      skills: payloads.filter((payload) => payload.kind === 'skill'),
      profiles: payloads.filter((payload) => payload.kind === 'profile'),
      prompts: payloads.filter((payload) => payload.kind === 'prompt'),
      principles: payloads.filter((payload) => payload.kind === 'principle'),
      playbooks: payloads.filter((payload) => payload.kind === 'playbook'),
      user,
      montflowUpdate,
      configFailure,
    };

    return { ...result, message: payloadDoctorMessage(result, invocation) };
  }).pipe(Effect.provide(NodeLive));

/**
 * Nearest ancestor of `startDir` containing a `.git` entry, so payloads land at
 * the repository root, never a subdirectory. Falls back to `startDir`.
 * @param startDir - directory to search from
 * @returns Effect resolving to the repository root
 */
export const resolveRepoRoot = (startDir: string): Effect.Effect<string> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    let current = startDir;

    for (;;) {
      if (yield* fs.exists(path.join(current, '.git'))) return current;
      const parent = path.dirname(current);

      if (parent === current) return startDir;
      current = parent;
    }
  }).pipe(
    Effect.orElseSucceed(() => startDir),
    Effect.provide(NodeLive),
  );
