import { NodeCrypto, NodeFileSystem, NodePath } from '@effect/platform-node';
import { Clock, Data, Effect, Equal, FileSystem, Layer, Path, Result, Schema } from 'effect';
import {
  type Lock,
  type LockEntry,
  MONTFLOW_VERSION,
  STANDALONE_OWNER,
  type SkillsConfig,
  expectedTarget,
  hashArtifact,
  readConfig,
  readLock,
  writeLock,
} from '@montflow/cli';
import * as Selection from '../../modules/selection/index.js';
import * as Skill from '../../modules/skill/index.js';

/**
 * `mf skills sync` — copy this checkout's public skills into a workspace
 * `.agents/skills/` store.
 *
 * Structured options in, data out: the binary and the `/mf-skills sync` slash
 * command render the outcomes, this engine only decides them. Nothing here
 * reads argv, resolves the working directory, or writes to the console.
 *
 * Public means a `SKILL.md` frontmatter without `metadata.internal: true`.
 * Internal skills are reported as `skipped` and never copied. So are
 * CLI-owned skills: any skill a package lists in its `artifacts.json` ships
 * through that CLI's `doctor`, never through sync, so a workspace only gets
 * it when it installs that CLI. So are the skills the workspace's
 * `config.json → skills` ejects or deselects. Every skill sync writes is
 * recorded in the workspace's `lock.json` as owned by `montflow`.
 */

const NodeLive = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer, NodeCrypto.layer);

/** The default way a caller reaches `sync` when it does not say. */
export const DEFAULT_SYNC_INVOCATION = '/mf-skills sync';

/**
 * Root of the montflow checkout this package runs from. The module lives at
 * `<checkout>/packages/mf-skills/src/apps/sync`, so the checkout is five levels
 * up.
 * @param path - path service
 * @returns absolute checkout root
 */
export const checkoutRoot = (path: Path.Path): string =>
  path.resolve(import.meta.dirname, '..', '..', '..', '..', '..');

/**
 * Skills store under a checkout or workspace root:
 * `<root>/.agents/skills`.
 * @param path - path service
 * @param root - checkout or workspace root
 * @returns absolute store directory
 */
export const skillsStoreDir = (path: Path.Path, root: string): string =>
  path.join(root, '.agents', 'skills');

/** A flag value that is set, or undefined when it is absent or empty. */
const given = (value: string | undefined): string | undefined =>
  value === undefined || value === '' ? undefined : value;

/**
 * Resolve the source checkout when the caller gave no `--source`.
 *
 * The package-relative checkout wins because a source checkout must read its
 * own skills. A compiled binary has no source directory, so the caller's
 * working directory is accepted as a fallback — but only when it looks like a
 * montflow checkout, never merely because it has a `.agents/skills` store.
 * @param options - package-relative checkout and the caller's cwd, if any
 * @returns the checkout root to read from, or a displayable refusal
 */
export const resolveDefaultSource = (options: {
  readonly packageCheckout: string;
  readonly cwd?: string | undefined;
}): Effect.Effect<string, string> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const exists = (candidate: string) =>
      fs.exists(candidate).pipe(Effect.orElseSucceed(() => false));

    const hasStore = (root: string) => exists(skillsStoreDir(path, root));

    if (yield* hasStore(options.packageCheckout)) return options.packageCheckout;

    const cwd = given(options.cwd);

    if (cwd !== undefined) {
      const caller = path.resolve(cwd);

      const looksLikeCheckout =
        (yield* hasStore(caller)) &&
        (yield* exists(path.join(caller, 'packages', 'mf-skills', 'package.json')));

      if (looksLikeCheckout) return caller;
    }

    const attempted =
      cwd === undefined
        ? `'${options.packageCheckout}'`
        : `'${options.packageCheckout}' and '${path.resolve(cwd)}'`;

    return yield* Effect.fail(
      `sync: cannot find a montflow checkout to read skills from — tried ${attempted} and found no skills store; pass '--source <checkout>' naming a montflow checkout`,
    );
  }).pipe(Effect.provide(NodeLive));

/** Fate of one skill in a sync run. */
export type SyncOutcome = 'added' | 'updated' | 'unchanged' | 'skipped';

/** Fate of one file inside a synced skill. */
export type SyncFileOutcome = 'added' | 'updated' | 'unchanged';

/** One file's fate, for a `--verbose` renderer. Path is relative to the skill. */
export interface SyncFileStatus {
  readonly file: string;
  readonly outcome: SyncFileOutcome;
}

/** One skill's outcome plus the paths it came from and went to. */
export interface SyncSkillStatus {
  readonly name: string;
  readonly outcome: SyncOutcome;
  /** The skill's directory in the source checkout. */
  readonly source: string;
  /** The skill's directory in the workspace store. */
  readonly target: string;
  /**
   * Why a skill was skipped: `internal`, `cli-owned`, `ejected`, `excluded`,
   * `not-included`, or `diverged`; absent for every outcome but `skipped`.
   */
  readonly reason?: string | undefined;
  /** One entry per source file; empty for an internal (`skipped`) skill. */
  readonly files: ReadonlyArray<SyncFileStatus>;
}

/** Outcome of a sync run across every skill in the source store. */
export interface SyncResult {
  /** Source checkout root: the `--source` value. */
  readonly sourceRoot: string;
  /** Target workspace root: the `--target` value. */
  readonly targetRoot: string;
  /** Source store: `<sourceRoot>/.agents/skills`. */
  readonly source: string;
  /** Target store: `<targetRoot>/.agents/skills`. */
  readonly target: string;
  /** True when the run only reported and wrote nothing. */
  readonly check: boolean;
  /** How the caller reaches `sync`, so refusals name a typeable command. */
  readonly invocation: string;
  readonly skills: ReadonlyArray<SyncSkillStatus>;
  /** Names that were added or updated; empty when the target is current. */
  readonly changed: ReadonlyArray<string>;
  /** True when the target is behind the source. */
  readonly drifted: boolean;
  /** One line per `skills.include`/`exclude` selector that matches no standalone skill. */
  readonly warnings: ReadonlyArray<string>;
}

/** How to run: where to read, where to write, and whether to write. */
export interface SyncOptions {
  /**
   * Checkout to copy from (`--source`; `--from` is an alias). Defaults to the
   * checkout this package runs from.
   */
  readonly from?: string | undefined;
  /**
   * Workspace root owning `.agents/skills` (`--target`; `--dir` is an alias).
   * Defaults to the working directory; the caller passes `--target` or
   * `process.cwd()` in.
   */
  readonly dir?: string | undefined;
  /** Report only — compute the same outcomes, write nothing. */
  readonly check?: boolean;
  /**
   * Caller's working directory. Used only as a last-resort source checkout
   * when the package-relative one is not a checkout; the engine never reads
   * `process.cwd()` itself.
   */
  readonly cwd?: string | undefined;
  /**
   * How the caller reaches `sync`, used in refusals so the fix is typeable.
   * The binary passes `mf skills sync`; the slash command keeps the default.
   */
  readonly invocation?: string | undefined;
}

const reasonOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/** True when a `SKILL.md` frontmatter carries `metadata.internal: true`. */
export const isInternalSkill = (markdown: string): boolean =>
  Skill.hasMetadataFlag(markdown, 'internal');

/** True when two byte arrays hold the same bytes. */
const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.byteLength !== b.byteLength) return false;

  for (let index = 0; index < a.byteLength; index++) {
    if (a[index] !== b[index]) return false;
  }

  return true;
};

/** A file's bytes, or undefined when it cannot be read. */
const readIfPresent = (
  fs: FileSystem.FileSystem,
  file: string,
): Effect.Effect<Uint8Array | undefined> =>
  fs.readFile(file).pipe(Effect.orElseSucceed(() => undefined));

/** A file's text, or undefined when it cannot be read. */
const readTextIfPresent = (
  fs: FileSystem.FileSystem,
  file: string,
): Effect.Effect<string | undefined> =>
  fs.readFileString(file).pipe(Effect.orElseSucceed(() => undefined));

/** Sorted relative entries of one kind under `dir`, recursing when asked. */
const entriesUnder = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  dir: string,
  options: { readonly type: 'File' | 'Directory'; readonly recursive?: boolean },
): Effect.Effect<ReadonlyArray<string>, string> =>
  fs.readDirectory(dir, options.recursive === true ? { recursive: true } : undefined).pipe(
    Effect.mapError((cause) => `sync: cannot read '${dir}': ${reasonOf(cause)}`),
    Effect.flatMap((entries) =>
      Effect.forEach(entries, (entry) =>
        Effect.gen(function* () {
          const isLink = yield* fs.readLink(path.join(dir, entry)).pipe(
            Effect.as(true),
            Effect.orElseSucceed(() => false),
          );

          if (isLink) return undefined;

          return yield* fs.stat(path.join(dir, entry)).pipe(
            Effect.map((info) => (info.type === options.type ? entry : undefined)),
            Effect.orElseSucceed(() => undefined),
          );
        }),
      ),
    ),
    Effect.map((entries) =>
      entries.filter((entry): entry is string => entry !== undefined).toSorted(),
    ),
  );

/** Sorted directory names directly under `dir`, or a displayable refusal. */
const directoryNames = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  dir: string,
): Effect.Effect<ReadonlyArray<string>, string> =>
  entriesUnder(fs, path, dir, { type: 'Directory' });

/** The part of an `artifacts.json` sync reads: which skills a package ships. */
const PayloadSkills = Schema.fromJsonString(
  Schema.Struct({
    artifacts: Schema.Array(Schema.Struct({ kind: Schema.String, name: Schema.String })),
  }),
);

/**
 * Every skill some CLI ships through its `doctor`: the `skill` entries of
 * each `<checkout>/packages/*\/artifacts.json`. A manifest that cannot be read
 * or decoded contributes nothing; `mf-check` validates the manifests.
 * @param checkout - the montflow checkout sync copies from
 * @returns the skill names sync must leave to their CLI
 */
const cliOwnedSkills = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  checkout: string,
): Effect.Effect<ReadonlySet<string>> =>
  Effect.gen(function* () {
    const packages = path.join(checkout, 'packages');
    const names = yield* fs.readDirectory(packages).pipe(Effect.orElseSucceed(() => []));
    const owned = new Set<string>();

    for (const name of names) {
      const raw = yield* fs
        .readFileString(path.join(packages, name, 'artifacts.json'))
        .pipe(Effect.orElseSucceed(() => undefined));

      if (raw === undefined) continue;
      const decoded = Schema.decodeUnknownResult(PayloadSkills)(raw);

      if (Result.isFailure(decoded)) continue;

      for (const entry of decoded.success.artifacts) {
        if (entry.kind === 'skill') owned.add(entry.name);
      }
    }

    return owned;
  });

/** Sorted relative paths of every file under `dir`, recursively. */
const filesUnder = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  dir: string,
): Effect.Effect<ReadonlyArray<string>, string> =>
  entriesUnder(fs, path, dir, { type: 'File', recursive: true });

/**
 * A path's canonical location, or a marker for absent and dangling paths.
 * `realPath` both follows symlinks and detects a broken one, and `readLink`
 * separates a dangling link from a path that simply does not exist.
 */
type ResolvedPath = Data.TaggedEnum<{
  absent: {};
  present: { readonly real: string };
  dangling: {};
}>;

const ResolvedPath = Data.taggedEnum<ResolvedPath>();

const resolvePathIfPresent = (
  fs: FileSystem.FileSystem,
  candidate: string,
): Effect.Effect<ResolvedPath> =>
  fs.realPath(candidate).pipe(
    Effect.matchEffect({
      onSuccess: (real): Effect.Effect<ResolvedPath> =>
        Effect.succeed(ResolvedPath.present({ real })),
      onFailure: () =>
        fs.readLink(candidate).pipe(
          Effect.map((): ResolvedPath => ResolvedPath.dangling()),
          Effect.orElseSucceed((): ResolvedPath => ResolvedPath.absent()),
        ),
    }),
  );

/** True when `real` is the store itself or a descendant of it. */
const within = (path: Path.Path, storeRoot: string, real: string): boolean =>
  real === storeRoot || real.startsWith(`${storeRoot}${path.sep}`);

/** A target store: the path the caller named and its canonical location. */
interface StoreRoot {
  /** Unresolved `<root>/.agents/skills`; the containment walk stops here. */
  readonly path: string;
  /** Canonical store directory every target must live under. */
  readonly real: string;
}

/**
 * The canonical store root: a symlinked store is allowed, and its real path
 * becomes the containment root for every target beneath it. A store that does
 * not exist yet is canonicalized through its nearest existing ancestor, so a
 * symlinked parent (for example macOS `/var` -> `/private/var`) cannot make the
 * root disagree with the path the store resolves to once it is created.
 */
const storeRootOf = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  target: string,
): Effect.Effect<StoreRoot, string> =>
  Effect.gen(function* () {
    const store = path.resolve(target);
    let current = store;

    while (true) {
      const resolved = yield* resolvePathIfPresent(fs, current);

      if (ResolvedPath.$is('present')(resolved)) {
        return { path: store, real: path.join(resolved.real, path.relative(current, store)) };
      }

      if (ResolvedPath.$is('dangling')(resolved)) {
        return yield* Effect.fail(
          `sync: target store path '${current}' is a symbolic link that does not resolve`,
        );
      }

      const parent = path.dirname(current);

      if (parent === current) return { path: store, real: store };
      current = parent;
    }
  });

/**
 * Refuse any target path that leaves the store through the path itself or
 * through an existing ancestor.
 *
 * Walking up to the nearest existing ancestor is what a symlinked
 * subdirectory needs: a destination file that does not exist yet has no
 * `realPath` of its own, but the link that would create it does. The walk
 * stops at the store path, so a store that does not exist yet is ours to
 * create.
 */
const assertInsideStore = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  candidate: string,
  store: StoreRoot,
): Effect.Effect<void, string> =>
  Effect.gen(function* () {
    const floor = store.path;
    let current = path.resolve(candidate);

    while (true) {
      const resolved = yield* resolvePathIfPresent(fs, current);

      if (ResolvedPath.$is('dangling')(resolved)) {
        return yield* Effect.fail(
          `sync: refusing to write '${candidate}' — '${current}' is a symbolic link that does not resolve (target store '${store.real}')`,
        );
      }

      if (ResolvedPath.$is('present')(resolved)) {
        if (within(path, store.real, resolved.real)) return;

        return yield* Effect.fail(
          `sync: refusing to write '${candidate}' — '${current}' resolves to '${resolved.real}', outside the target store '${store.real}'`,
        );
      }

      // The store itself is absent: every component down to it is ours.
      if (current === floor) return;
      const parent = path.dirname(current);

      if (parent === current) return;
      current = parent;
    }
  });

/** Distinguishes sibling paths created by one process. */
let tempCounter = 0;

/**
 * A fresh sibling path beside `to`, so a rename never crosses a filesystem.
 * @param path - path service
 * @param to - destination path
 * @param stamp - run timestamp
 * @param suffix - `tmp` for staged bytes, `bak` for a copy of a destination
 * @returns a sibling path unique to this process
 */
const siblingPath = (path: Path.Path, to: string, stamp: number, suffix: 'tmp' | 'bak'): string => {
  tempCounter += 1;

  return path.join(
    path.dirname(to),
    `.${path.basename(to)}.${process.pid}.${stamp}.${tempCounter}.${suffix}`,
  );
};

/** A fresh temp path beside `to`, holding the bytes about to be published. */
const siblingTemp = (path: Path.Path, to: string, stamp: number): string =>
  siblingPath(path, to, stamp, 'tmp');

/** A fresh backup path beside `to`, holding a copy of the bytes it replaces. */
const siblingBackup = (path: Path.Path, to: string, stamp: number): string =>
  siblingPath(path, to, stamp, 'bak');

/** One destination copied aside so it can be restored if a later rename fails. */
interface Backup {
  readonly to: string;
  readonly path: string;
}

/** Remove one path, ignoring a path that is already gone or still non-empty. */
const discard = (fs: FileSystem.FileSystem, target: string): Effect.Effect<void> =>
  fs
    .remove(target, { force: true })
    .pipe(Effect.ignore({ log: 'Warn', message: `could not remove ${target}` }));

/**
 * Remove a directory this run created, including anything left inside it.
 *
 * `remove` without `recursive` refuses a directory outright (`EISDIR`), so a
 * cleanup that only removed files would leave every created level behind.
 */
const discardTree = (fs: FileSystem.FileSystem, target: string): Effect.Effect<void> =>
  fs
    .remove(target, { recursive: true, force: true })
    .pipe(Effect.ignore({ log: 'Warn', message: `could not remove ${target}` }));

/**
 * Remove every path, one failure at a time.
 *
 * Each removal is ignored on its own, so one path that is already gone or
 * still non-empty cannot abort the rest of the cleanup.
 */
const discardEach = (
  fs: FileSystem.FileSystem,
  paths: ReadonlyArray<string>,
  remove: (fs: FileSystem.FileSystem, target: string) => Effect.Effect<void> = discard,
): Effect.Effect<void> =>
  Effect.forEach(paths, (target) => remove(fs, target), { discard: true, concurrency: 1 });

/** Path depth by separator, used to remove children before their parents. */
const depthOf = (candidate: string): number => candidate.split(/[\\/]/u).length;

/**
 * Directories ordered child-first.
 *
 * `ensureDirectory` records each call's levels deepest-first, but calls happen
 * in source order: a skill's `alpha` may be created before its `alpha/docs`.
 * Sorting by depth keeps a parent from being attempted while a child remains.
 */
const deepestFirst = (directories: ReadonlyArray<string>): ReadonlyArray<string> =>
  directories.toSorted((a, b) => depthOf(b) - depthOf(a));

/**
 * Create `directory` if needed, recording the levels this call added
 * deepest-first.
 *
 * A failed skill must not even leave empty directories behind, so the caller
 * can remove exactly what it created. Removal stays child-first: the caller
 * orders the accumulated list by depth, because later calls can add a child of
 * a directory an earlier call created.
 */
const ensureDirectory = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  directory: string,
  created: Array<string>,
): Effect.Effect<void, string> =>
  Effect.gen(function* () {
    const missing: Array<string> = [];
    let current = directory;

    while (true) {
      const exists = yield* fs.exists(current).pipe(Effect.orElseSucceed(() => true));

      if (exists) break;
      missing.push(current);
      const parent = path.dirname(current);

      if (parent === current) break;
      current = parent;
    }

    yield* fs
      .makeDirectory(directory, { recursive: true })
      .pipe(Effect.mapError((cause) => `sync: cannot create '${directory}': ${reasonOf(cause)}`));
    created.push(...missing);
  });

/**
 * Write `bytes` to a fresh sibling temp beside `to`.
 *
 * Staging only: the caller renames once every file of the skill is staged, so
 * a failure part way through a skill leaves the target byte-identical.
 */
const stageFile = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  to: string,
  bytes: Uint8Array,
  stamp: number,
  created: Array<string>,
): Effect.Effect<StagedFile, string> =>
  Effect.gen(function* () {
    const directory = path.dirname(to);
    yield* ensureDirectory(fs, path, directory, created);
    const temp = siblingTemp(path, to, stamp);
    yield* fs
      .writeFile(temp, bytes)
      .pipe(Effect.mapError((cause) => `sync: cannot write '${to}': ${reasonOf(cause)}`));

    return { to, temp };
  });

/** One staged file: bytes in `temp`, destined for `to`. */
interface StagedFile {
  readonly to: string;
  readonly temp: string;
}

/** Bytes to publish for one target path. */
interface PlannedWrite {
  readonly to: string;
  readonly bytes: Uint8Array;
}

/**
 * Publish one skill's changed files, all or nothing per skill.
 *
 * Every file is staged as a sibling temp first; only when all of them exist is
 * any destination touched. Existing destinations are then copied to sibling
 * backups, the temps renamed over them, and the backups removed on success. A
 * staging failure removes every temp and directory it created and leaves the
 * target untouched. A backup or rename failure removes whatever this run has
 * already published, restores the backups, and clears the remaining temps, so
 * the skill keeps its previous bytes and no `.tmp`/`.bak` survives.
 *
 * The backup is a copy, never a rename: the destination stays at its path for
 * the whole publish window, so a process death between backup and publish
 * leaves the old bytes in place instead of a missing file and an orphaned
 * `.bak`.
 */
const writeStaged = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  files: ReadonlyArray<PlannedWrite>,
  stamp: number,
): Effect.Effect<void, string> =>
  Effect.gen(function* () {
    const staged: Array<StagedFile> = [];
    const created: Array<string> = [];
    const backups: Array<Backup> = [];
    const applied: Array<string> = [];

    /** Drop the staged temps and every directory staging created. */
    const discardStaging = Effect.suspend(() =>
      Effect.gen(function* () {
        yield* discardEach(
          fs,
          staged.map((file) => file.temp),
        );
        // Child before parent: a parent only becomes removable once its
        // children are gone.
        yield* discardEach(fs, deepestFirst(created), discardTree);
      }),
    );

    yield* Effect.forEach(
      files,
      (file) =>
        stageFile(fs, path, file.to, file.bytes, stamp, created).pipe(
          Effect.tap((stagedFile) =>
            Effect.sync(() => {
              staged.push(stagedFile);
            }),
          ),
          Effect.tapError(() => discardStaging),
        ),
      { discard: true, concurrency: 1 },
    );

    /**
     * Undo the publish phase: remove the destinations this run created, put
     * every copied destination back with an atomic rename, then clear temps
     * and directories. A destination that existed before stays present for the
     * whole rollback — the backup is renamed over it, not to it.
     */
    const rollback = Effect.suspend(() =>
      Effect.gen(function* () {
        const backedUp = new Set(backups.map((backup) => backup.to));
        yield* discardEach(
          fs,
          applied.filter((to) => !backedUp.has(to)),
        );

        for (const backup of backups.toReversed()) {
          yield* fs.rename(backup.path, backup.to).pipe(
            // A rename within one directory should not fail; if it does, copy
            // the bytes back so the destination still holds the old content.
            Effect.catch(() =>
              fs.copyFile(backup.path, backup.to).pipe(Effect.andThen(discard(fs, backup.path))),
            ),
            Effect.ignore({ log: 'Warn', message: `could not restore ${backup.to}` }),
          );
        }

        yield* discardStaging;
      }),
    );

    // Copy every existing destination aside before touching any of them, so a
    // later rename failure can restore the whole skill. Copying, not renaming,
    // keeps each destination present until its own atomic rename replaces it.
    // A directory is left in place: it is a pre-existing collision, and the
    // rename must refuse rather than overwrite it.
    yield* Effect.forEach(
      staged,
      (file) =>
        Effect.gen(function* () {
          const existing = yield* fs.stat(file.to).pipe(Effect.orElseSucceed(() => undefined));

          if (existing === undefined || existing.type === 'Directory') return;
          const backup = siblingBackup(path, file.to, stamp);
          yield* fs
            .copyFile(file.to, backup)
            .pipe(
              Effect.mapError((cause) => `sync: cannot write '${file.to}': ${reasonOf(cause)}`),
            );
          backups.push({ to: file.to, path: backup });
        }).pipe(Effect.tapError(() => rollback)),
      { discard: true, concurrency: 1 },
    );

    yield* Effect.forEach(
      staged,
      (file) =>
        fs.rename(file.temp, file.to).pipe(
          Effect.mapError((cause) => `sync: cannot write '${file.to}': ${reasonOf(cause)}`),
          Effect.tap(() =>
            Effect.sync(() => {
              applied.push(file.to);
            }),
          ),
          Effect.tapError(() => rollback),
        ),
      { discard: true, concurrency: 1 },
    );

    // Published: the replaced bytes are no longer needed.
    yield* discardEach(
      fs,
      backups.map((backup) => backup.path),
    );
  });

/** Copy one public skill's files, writing only the bytes that differ. */
const syncSkill = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  name: string,
  sourceRoot: string,
  targetRoot: string,
  store: StoreRoot,
  check: boolean,
  owned: ReadonlySet<string>,
  selection: SkillsConfig,
): Effect.Effect<SyncSkillStatus | undefined, string> =>
  Effect.gen(function* () {
    const source = path.join(sourceRoot, name);
    const target = path.join(targetRoot, name);
    const markdown = yield* readTextIfPresent(fs, path.join(source, 'SKILL.md'));

    const skipped = (reason: string): SyncSkillStatus => ({
      name,
      outcome: 'skipped',
      source,
      target,
      reason,
      files: [],
    });

    if (markdown === undefined) return undefined;

    if (isInternalSkill(markdown)) return skipped('internal');

    if (owned.has(name)) return skipped('cli-owned');

    if (Selection.isEjected(selection, name)) return skipped('ejected');
    const verdict = Selection.verdictOf(selection, Selection.candidateOf(name, markdown));

    if (verdict !== 'selected') return skipped(verdict);

    // A diverged target is the workspace's own copy: it carries
    // `metadata.diverged: true` and is edited locally, so sync leaves it alone
    // (and reports it skipped rather than drift). The source's diverged flag
    // keeps its meaning from the verifier — only the target copy decides
    // whether sync overwrites it.
    const targetMarkdown = yield* readTextIfPresent(fs, path.join(target, 'SKILL.md'));

    if (targetMarkdown !== undefined && Skill.hasMetadataFlag(targetMarkdown, 'diverged')) {
      return skipped('diverged');
    }

    const files = yield* filesUnder(fs, path, source);
    yield* assertInsideStore(fs, path, target, store);
    const targetPresent = ResolvedPath.$is('present')(yield* resolvePathIfPresent(fs, target));

    // One pass decides every outcome and holds the bytes that differ, so the
    // whole skill can be staged before any of it is published.
    const plan = yield* Effect.forEach(files, (file) =>
      Effect.gen(function* () {
        const from = path.join(source, file);
        const to = path.join(target, file);
        yield* assertInsideStore(fs, path, to, store);

        const bytes = yield* fs
          .readFile(from)
          .pipe(Effect.mapError((cause) => `sync: cannot read '${from}': ${reasonOf(cause)}`));

        const existing = yield* readIfPresent(fs, to);

        const outcome: SyncFileOutcome =
          existing === undefined ? 'added' : sameBytes(existing, bytes) ? 'unchanged' : 'updated';

        return { file, outcome, to, bytes } satisfies SyncFileStatus & PlannedWrite;
      }),
    );

    const pending = plan.filter((file) => file.outcome !== 'unchanged');

    if (!check && pending.length > 0) {
      yield* writeStaged(fs, path, pending, yield* Clock.currentTimeMillis);
    }

    const statuses = plan.map(({ file, outcome }) => ({ file, outcome }));
    const changed = statuses.some((status) => status.outcome !== 'unchanged');
    const outcome: SyncOutcome = !targetPresent ? 'added' : changed ? 'updated' : 'unchanged';

    return { name, outcome, source, target, files: statuses };
  });

/**
 * A skill's failure, naming what the run already published before it stopped.
 *
 * Skills are published one at a time, so a later failure can follow earlier
 * writes; the reader needs to know which skills are already at the new bytes.
 */
const failureReport = (
  message: string,
  applied: ReadonlyArray<SyncSkillStatus>,
  failed: string,
): string => {
  const done = applied.map((skill) => `${skill.name} (${skill.outcome})`).join(', ');

  return applied.length === 0
    ? `${message}; failed: ${failed}`
    : `${message} — already applied: ${done}; failed: ${failed}`;
};

/**
 * Publish every public skill from a checkout into a workspace store.
 *
 * Idempotent: only files whose bytes differ are written, and target skills or
 * files absent from the source are never deleted. `check` computes the same
 * outcomes without writing; `drifted` reports whether anything would change.
 * Otherwise every skill sync copied or found current is recorded in the
 * target's `lock.json`, which is written once at the end.
 *
 * Skills are published sequentially so a mid-run failure can name the skills
 * already applied, and each skill is staged in full before anything is
 * renamed, so a failure never leaves a half-synced skill behind.
 * @param options - source checkout, target workspace, and mode
 * @returns per-skill outcomes plus the aggregate drift flag
 */
export const runSync = (options: SyncOptions = {}): Effect.Effect<SyncResult, string> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const cwd = given(options.cwd);

    const sourceRoot =
      given(options.from) ??
      (yield* resolveDefaultSource({ packageCheckout: checkoutRoot(path), cwd }));

    const targetRoot = given(options.dir) ?? cwd ?? '.';
    const check = options.check === true;
    const invocation = options.invocation ?? DEFAULT_SYNC_INVOCATION;
    const source = skillsStoreDir(path, sourceRoot);
    const target = skillsStoreDir(path, targetRoot);

    const present = yield* fs.exists(source).pipe(Effect.orElseSucceed(() => false));

    if (!present) {
      return yield* Effect.fail(
        `sync: no skills store at '${source}' — check out montflow there, or point at a checkout with '${invocation} --source <checkout>'`,
      );
    }

    const [config, lock] = yield* Effect.all([readConfig(targetRoot), readLock(targetRoot)]).pipe(
      Effect.mapError((error) => `sync: ${error.message}`),
    );

    const selection = config.skills ?? {};
    const names = yield* directoryNames(fs, path, source);
    const store = yield* storeRootOf(fs, path, target);
    const owned = yield* cliOwnedSkills(fs, path, sourceRoot);
    const skills: Array<SyncSkillStatus> = [];
    const applied: Array<SyncSkillStatus> = [];

    for (const name of names) {
      const status = yield* syncSkill(
        fs,
        path,
        name,
        source,
        target,
        store,
        check,
        owned,
        selection,
      ).pipe(Effect.mapError((message) => failureReport(message, applied, name)));

      if (status === undefined) continue;
      skills.push(status);

      if (status.outcome === 'added' || status.outcome === 'updated') applied.push(status);
    }

    // Directories without a `SKILL.md` are not skills, so `names` being
    // non-empty proves nothing: a store holding only notes still has no skill
    // to verify, and reporting it current would bless a mistyped `--source`.
    if (skills.length === 0) {
      return yield* Effect.fail(
        `sync: no skill directories in source store '${source}' — name a checkout with skills: '${invocation} --source <checkout>'`,
      );
    }

    const changed = skills.flatMap((skill) =>
      skill.outcome === 'added' || skill.outcome === 'updated' ? [skill.name] : [],
    );

    if (!check) {
      const recorded = yield* Effect.forEach(
        skills.filter((skill) => skill.outcome !== 'skipped'),
        (skill) => {
          const key = expectedTarget('skill', skill.name);

          return hashArtifact(targetRoot, key, 'tree').pipe(
            Effect.map((hash): readonly [string, LockEntry] => [
              key,
              { kind: 'skill', package: STANDALONE_OWNER, hash },
            ]),
            Effect.mapError((cause) => `sync: cannot hash '${skill.target}': ${reasonOf(cause)}`),
          );
        },
      );

      const next: Lock = {
        montflow: lock?.montflow ?? MONTFLOW_VERSION,
        artifacts: { ...lock?.artifacts, ...Object.fromEntries(recorded) },
      };

      if (!Equal.equals(lock, next)) {
        yield* writeLock(targetRoot, next).pipe(
          Effect.mapError((error) => `sync: ${error.message}`),
        );
      }
    }

    const candidates = yield* Effect.forEach(names, (name) =>
      readTextIfPresent(fs, path.join(source, name, 'SKILL.md')).pipe(
        Effect.map((markdown) =>
          markdown === undefined || isInternalSkill(markdown) || owned.has(name)
            ? []
            : [Selection.candidateOf(name, markdown)],
        ),
      ),
    );

    return {
      sourceRoot,
      targetRoot,
      source,
      target,
      check,
      invocation,
      skills,
      changed,
      drifted: changed.length > 0,
      warnings: Selection.unmatchedSelectors(selection, candidates.flat()),
    };
  }).pipe(Effect.provide(NodeLive));
