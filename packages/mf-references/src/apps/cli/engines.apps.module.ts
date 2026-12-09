import { NodeChildProcessSpawner, NodeFileSystem, NodePath } from '@effect/platform-node';
import { matchesGlob } from '@montflow/cli';
import { Effect, FileSystem, Layer, Option, Path } from 'effect';
import type { PlatformError } from 'effect/PlatformError';
import * as Git from '../../modules/git/index.js';
import * as Reference from '../../modules/reference/index.js';
import * as Verifier from '../../modules/verifier/index.js';
import { CloneProbe, ReferenceStore } from '../../services/index.js';
import * as DoctorApp from '../doctor/index.js';
import * as UpdateWizard from './update-wizard/index.js';

/**
 * The operations `mf references` offers, as plain Effect functions over the
 * reference store and the git lifecycle.
 *
 * Free of argv, of a UI, and of any notion of a "front end": the binary
 * (`command.apps.module.ts`) and the `/mf-references` slash command
 * (`slash.apps.module.ts`) are thin adapters over this module, so the two
 * surfaces cannot drift. Every engine fails with a displayable string.
 */

/** Where a reference store lives: a workspace root, or an explicit `--dir`. */
export interface StoreScope {
  /** Project working directory. */
  readonly cwd: string;
  /** Explicit workspace root, resolved against `cwd` when set. */
  readonly dir?: string | undefined;
}

/** The workspace root one scope names, with `--dir` resolved against the caller's cwd. */
export const rootOf = (scope: StoreScope): Effect.Effect<string, never, Path.Path> =>
  Path.Path.pipe(
    Effect.map((path) =>
      scope.dir === undefined ? scope.cwd : path.resolve(scope.cwd, scope.dir),
    ),
  );

/** Every service an engine may need. */
export type EngineDeps =
  | FileSystem.FileSystem
  | Path.Path
  | ReferenceStore.ReferenceStore
  | CloneProbe.CloneProbe
  | Git.GitPort
  | Git.GitLifecycle;

/** Default invocation named by actionable messages. */
export const DEFAULT_INVOCATION = Git.DEFAULT_INVOCATION;

/** Workspace-relative clone path, as reports print it. */
const relativeClone = (slug: string): string => Reference.cloneRelativePath(slug);

const isStoreError = (
  error: ReferenceStore.StoreError | PlatformError,
): error is ReferenceStore.StoreError => error instanceof ReferenceStore.StoreError;

const storeError = (error: ReferenceStore.StoreError | PlatformError): string =>
  isStoreError(error) ? `failed: ${error.reason}` : `failed: ${error.message}`;

const lifecycleError = (error: Git.LifecycleError): string =>
  isStoreError(error) ? `failed: ${error.reason}` : `failed: ${error.message}`;

const unknownReference = (name: string, invocation: string): string =>
  `refused: unknown reference '${name}'; run '${invocation} list'`;

/** B001's slug rule, enforced on every name a CLI or slash surface accepts. */
const invalidName = (name: string): string | undefined =>
  !Reference.isValidName(name) || name.length > 64
    ? `refused: invalid name '${name}': must match ^[a-z0-9]+(-[a-z0-9]+)*$`
    : undefined;

const storeRootMissing = (invocation: string): string =>
  `Store root ${Reference.STORE_DIR}/ is missing; run '${invocation} doctor'.`;

/** True when anything exists at one clone path, including a symlink. */
const installedAt = (fs: FileSystem.FileSystem, clone: string): Effect.Effect<boolean, never> =>
  Effect.gen(function* () {
    const link = yield* fs.readLink(clone).pipe(Effect.option);

    if (Option.isSome(link)) return true;
    const info = yield* fs.stat(clone).pipe(Effect.orElseSucceed(() => undefined));

    return info !== undefined;
  });

/** One `list` row. */
export interface ReferenceRow {
  readonly slug: string;
  readonly purpose: string;
  readonly url: string;
  readonly ref?: string | undefined;
  /** Classified recorded `ref:` kind, for the `--verbose` ref column. */
  readonly refKind?: Git.RefKind | undefined;
  readonly installed: boolean;
  readonly entryPath: string;
  readonly path: string;
}

/** `list` options. Unknown `--status` values are refused. */
export interface ListOptions {
  readonly status?: string | undefined;
  /** Glob over the slug: `*` any run, `?` one character. */
  readonly name?: string | undefined;
  readonly invocation?: string | undefined;
}

/**
 * Every store entry with its clone presence, slug-sorted.
 * @param scope - store scope
 * @param options - optional `installed`/`missing` filter and slug glob
 * @returns one row per matching entry
 */
export const list = (
  scope: StoreScope,
  options: ListOptions = {},
): Effect.Effect<ReadonlyArray<ReferenceRow>, string, EngineDeps> =>
  Effect.gen(function* () {
    const invocation = options.invocation ?? DEFAULT_INVOCATION;
    const filter = options.status;

    if (filter !== undefined && filter !== 'installed' && filter !== 'missing') {
      return yield* Effect.fail(`refused: unknown status '${filter}'; use installed or missing`);
    }

    const store = yield* ReferenceStore.ReferenceStore;
    const fs = yield* FileSystem.FileSystem;
    const root = yield* rootOf(scope);
    const snapshot = yield* store.scan(root).pipe(Effect.mapError(storeError));

    if (!snapshot.present) return yield* Effect.fail(storeRootMissing(invocation));

    const rows: Array<ReferenceRow> = [];

    for (const entry of snapshot.entries) {
      const decoded =
        entry.raw === undefined
          ? ({ kind: 'missing' } as const)
          : Reference.decodeReferenceFileDetailed(entry.raw);

      const mismatched = decoded.kind === 'valid' && decoded.document.reference.name !== entry.slug;

      const purpose = mismatched
        ? `(invalid entry: name '${decoded.document.reference.name}' does not match directory '${entry.slug}')`
        : decoded.kind === 'valid'
          ? decoded.document.reference.purpose
          : decoded.kind === 'invalid'
            ? `(invalid entry: ${decoded.reason})`
            : '(no REFERENCE.md)';

      const installed = yield* installedAt(fs, Reference.clonePath(root, entry.slug));

      if (filter === 'installed' && !installed) continue;

      if (filter === 'missing' && installed) continue;

      if (options.name !== undefined && !matchesGlob(options.name, entry.slug)) continue;

      const row: ReferenceRow = {
        slug: entry.slug,
        purpose,
        url: decoded.kind === 'valid' && !mismatched ? decoded.document.reference.url : '',
        installed,
        entryPath: Reference.entryPath(entry.slug),
        path: relativeClone(entry.slug),
      };

      rows.push(
        decoded.kind === 'valid' && !mismatched && decoded.document.reference.ref !== undefined
          ? {
              ...row,
              ref: decoded.document.reference.ref,
              refKind: Git.classifyRefSpelling(decoded.document.reference.ref),
            }
          : row,
      );
    }

    return rows;
  });

/**
 * One entry's raw `REFERENCE.md` bytes.
 * @param scope - store scope
 * @param name - entry slug
 * @param invocation - caller form used in fix-it text
 * @returns the file contents, byte for byte
 */
export const show = (
  scope: StoreScope,
  name: string,
  invocation: string = DEFAULT_INVOCATION,
): Effect.Effect<string, string, EngineDeps> =>
  Effect.gen(function* () {
    const bad = invalidName(name);

    if (bad !== undefined) return yield* Effect.fail(bad);
    const store = yield* ReferenceStore.ReferenceStore;
    const root = yield* rootOf(scope);
    const exists = yield* store.exists(root, name).pipe(Effect.mapError(storeError));

    if (!exists) return yield* Effect.fail(unknownReference(name, invocation));

    return yield* store
      .readRaw(root, name)
      .pipe(
        Effect.mapError(
          (error) => `failed: could not read ${Reference.entryPath(name)}: ${error.reason}`,
        ),
      );
  });

/** One verified file in a report. */
export interface VerifyEntryReport {
  readonly path: string;
  readonly valid: boolean;
  readonly issues: ReadonlyArray<Verifier.Issue>;
}

/** One `verify` run: files, counts, and whether the store root was absent. */
export interface VerifyReport {
  readonly entries: ReadonlyArray<VerifyEntryReport>;
  /** Committed packaged-skill findings, one block per shipped skill. */
  readonly skills: ReadonlyArray<VerifyEntryReport>;
  readonly issueCount: number;
  readonly warningCount: number;
  readonly storeMissing: boolean;
}

/** `verify` options; `--clones` is the only git-reading path. */
export interface VerifyOptions {
  readonly name?: string | undefined;
  readonly all?: boolean | undefined;
  readonly clones?: boolean | undefined;
  readonly invocation?: string | undefined;
  /** Packaged-skills directory override; the shipped `skills/` by default. */
  readonly skillsDir?: string | undefined;
}

/** A whole-store verification report, shaped like a single-entry one. */
export type VerifyAllReport = VerifyReport;

/**
 * CI-safe registry verification. Plain reads committed store bytes only; with
 * `--clones` it adds local clone truth through {@link CloneProbe}.
 * @param scope - store scope
 * @param options - name, `--all`, and `--clones`
 * @returns the report; `issueCount` counts error-severity findings
 */
export const verify = (
  scope: StoreScope,
  options: VerifyOptions = {},
): Effect.Effect<VerifyReport, string, EngineDeps> =>
  Effect.gen(function* () {
    const invocation = options.invocation ?? DEFAULT_INVOCATION;

    if (options.name !== undefined && options.all === true) {
      return yield* Effect.fail('usage: pass either <name> or --all, not both');
    }

    if (options.name !== undefined) {
      const bad = invalidName(options.name);

      if (bad !== undefined) return yield* Effect.fail(bad);
    }

    const store = yield* ReferenceStore.ReferenceStore;
    const root = yield* rootOf(scope);
    const snapshot = yield* store.scan(root).pipe(Effect.mapError(storeError));

    let selected = snapshot;

    if (snapshot.present && options.name !== undefined) {
      const name = options.name;
      const entry = snapshot.entries.find((candidate) => candidate.slug === name);

      if (entry === undefined) return yield* Effect.fail(unknownReference(name, invocation));
      selected = { present: true, entries: [entry] };
    }

    const verified = Verifier.verifyStore(selected, { root, invocation });

    const issuesByPath = new Map<string, Array<Verifier.Issue>>(
      verified.entries.map((entry) => [entry.entry, [...entry.issues]]),
    );

    if (options.clones === true && selected.present) {
      const probe = yield* CloneProbe.CloneProbe;

      for (const source of selected.entries) {
        const document =
          source.raw === undefined ? undefined : Reference.decodeReferenceFile(source.raw);

        if (document === undefined) continue;
        const observation = yield* probe.probe(root, document.reference);

        const cloneResult = Verifier.verifyClone(observation, document.reference, {
          root,
          invocation,
        });

        issuesByPath.get(Reference.entryPath(source.slug))?.push(...cloneResult.issues);
      }
    }

    const entries: Array<VerifyEntryReport> = verified.entries.map((entry) => {
      const issues = issuesByPath.get(entry.entry) ?? [];

      return { path: entry.entry, valid: Verifier.noErrors(issues), issues };
    });

    const skills = yield* DoctorApp.verifyPackagedSkills(
      options.skillsDir === undefined ? {} : { skillsDir: options.skillsDir },
    );

    const allIssues = [...entries, ...skills].flatMap((entry) => entry.issues);

    return {
      entries,
      skills,
      issueCount: Verifier.errorCount(allIssues),
      warningCount: Verifier.warningCount(allIssues),
      storeMissing: !snapshot.present,
    };
  });

/**
 * Whole-store verification, the `--all` form of {@link verify}.
 * @param scope - store scope
 * @param options - `--clones` and invocation text
 * @returns the whole-store report
 */
export const verifyAll = (
  scope: StoreScope,
  options: Omit<VerifyOptions, 'name' | 'all'> = {},
): Effect.Effect<VerifyAllReport, string, EngineDeps> =>
  verify(scope, { ...options, all: true, name: undefined });

/** `add` options; the URL is the positional argument. */
export interface AddOptions {
  readonly name?: string | undefined;
  readonly ref?: string | undefined;
  readonly purpose?: string | undefined;
  readonly invocation?: string | undefined;
}

/**
 * Register and clone one https URL. A registered URL routes to `update`.
 * @param scope - store scope
 * @param url - the https URL argument
 * @param options - slug, ref, purpose, invocation
 * @returns the created or routed result, or a refusal
 */
export const add = (
  scope: StoreScope,
  url: string,
  options: AddOptions = {},
): Effect.Effect<Git.AddResult, string, EngineDeps> =>
  Effect.gen(function* () {
    const lifecycle = yield* Git.GitLifecycle;
    const root = yield* rootOf(scope);

    return yield* lifecycle
      .add(root, {
        url,
        name: options.name,
        ref: options.ref,
        purpose: options.purpose,
        invocation: options.invocation,
      })
      .pipe(Effect.mapError(lifecycleError));
  });

/** `update` options. */
export interface UpdateOptions {
  readonly force?: boolean | undefined;
  readonly invocation?: string | undefined;
  /** A commit/tag/branch pin to write to `REFERENCE.md` before the refresh. */
  readonly ref?: string | undefined;
  /** Remove the `ref:` line from `REFERENCE.md` and follow the branch. */
  readonly latest?: boolean | undefined;
}

/**
 * Refresh one entry addressed by name or URL.
 * @param scope - store scope
 * @param target - a slug or an https URL
 * @param options - `--force` and invocation text
 * @returns the update result, or a refusal
 */
export const update = (
  scope: StoreScope,
  target: string,
  options: UpdateOptions = {},
): Effect.Effect<Git.UpdateResult, string, EngineDeps> =>
  Effect.gen(function* () {
    const lifecycle = yield* Git.GitLifecycle;
    const root = yield* rootOf(scope);

    return yield* lifecycle
      .update(root, target, {
        force: options.force,
        invocation: options.invocation,
        ref: options.ref,
        latest: options.latest,
      })
      .pipe(Effect.mapError(lifecycleError));
  });

/** True when an `add` or `update` result is a refusal or failure. */
export const isFailure = (
  result: Git.AddResult | Git.UpdateResult,
): result is Git.LifecycleFailure => result.kind === 'refused' || result.kind === 'failed';

/** One `update --all` row. */
export interface UpdateAllEntry {
  readonly slug: string;
  readonly result: Git.UpdateResult;
}

/** A whole `update --all` run. */
export interface UpdateAllReport {
  readonly entries: ReadonlyArray<UpdateAllEntry>;
  readonly summary: string;
  readonly failed: boolean;
}

/**
 * Refresh every entry in slug order, sequentially, continuing past failures.
 * @param scope - store scope
 * @param options - `--force` and invocation text
 * @returns every entry's result plus a summary line
 */
export const updateAll = (
  scope: StoreScope,
  options: UpdateOptions = {},
): Effect.Effect<UpdateAllReport, string, EngineDeps> =>
  Effect.gen(function* () {
    const store = yield* ReferenceStore.ReferenceStore;
    const lifecycle = yield* Git.GitLifecycle;
    const root = yield* rootOf(scope);
    const snapshot = yield* store.scan(root).pipe(Effect.mapError(storeError));

    if (!snapshot.present) {
      return yield* Effect.fail(storeRootMissing(options.invocation ?? DEFAULT_INVOCATION));
    }

    const slugs = snapshot.entries.map((entry) => entry.slug).toSorted();
    const entries: Array<UpdateAllEntry> = [];

    for (const slug of slugs) {
      const result = yield* lifecycle
        .update(root, slug, {
          force: options.force,
          invocation: options.invocation,
          ref: options.ref,
          latest: options.latest,
        })
        .pipe(Effect.mapError(lifecycleError));

      entries.push({ slug, result });
    }

    const present = entries.filter(
      (entry) =>
        entry.result.kind === 'created' ||
        entry.result.kind === 'present' ||
        entry.result.kind === 'updated',
    ).length;

    const failed = entries.length - present;

    return {
      entries,
      summary: `summary total=${entries.length} present=${present} failed=${failed}`,
      failed: failed > 0,
    };
  });

/** A resolved store entry plus its clone path, for the wizard to address. */
const wizardClonePath = (root: string, slug: string): string => Reference.clonePath(root, slug);

/**
 * Run the interactive `update --wizard` prompt and then the chosen update.
 *
 * TTY-gated: when `interactive` is false the caller should have routed to the
 * plain `update` path already (this method still refuses with a usage error).
 * The prompt is driven through injected io seams so it is headless-testable.
 * @param scope - store scope
 * @param target - the entry slug or URL
 * @param options - `--force`, invocation text, and an interactivity override
 * @returns the update result for the chosen target, or a refusal
 */
export const updateWizard = (
  scope: StoreScope,
  target: string,
  options: UpdateOptions & {
    readonly interactive?: boolean | undefined;
    readonly readLine?: UpdateWizard.WizardInput['readLine'] | undefined;
    readonly write?: UpdateWizard.WizardOutput['write'] | undefined;
  } = {},
): Effect.Effect<Git.UpdateResult, string, EngineDeps> =>
  Effect.gen(function* () {
    const lifecycle = yield* Git.GitLifecycle;
    const git = yield* Git.GitPort;
    const root = yield* rootOf(scope);
    const invocation = options.invocation ?? DEFAULT_INVOCATION;

    if (options.interactive === false) {
      return yield* Effect.fail(
        `usage: ${invocation} update <name|url> --wizard requires a terminal (stdin is not a TTY)`,
      );
    }

    const store = yield* ReferenceStore.ReferenceStore;
    const snapshot = yield* store.scan(root).pipe(Effect.mapError(storeError));

    if (!snapshot.present) return yield* Effect.fail(storeRootMissing(invocation));
    const entry = snapshot.entries.find((candidate) => candidate.slug === target);

    if (entry === undefined) return yield* Effect.fail(unknownReference(target, invocation));
    const clone = wizardClonePath(root, target);
    const dirty = yield* git.isDirty(clone);
    const dirtyNow = dirty.ok && dirty.dirty;

    const out: UpdateWizard.WizardOutput = {
      write: options.write ?? ((text) => Effect.sync(() => process.stdout.write(`${text}\n`))),
    };

    if (options.readLine === undefined) {
      return yield* Effect.fail(
        `refused: no interactive line reader for ${invocation} update <name|url> --wizard`,
      );
    }

    const input: UpdateWizard.WizardInput = { readLine: options.readLine };

    const chosen = yield* UpdateWizard.runWizard({
      git,
      clone,
      dirty: dirtyNow,
      out,
      input,
    }).pipe(Effect.mapError((cancel) => `refused: ${cancel.message}`));

    const result = UpdateWizard.WizardTarget.$is('latest')(chosen)
      ? yield* lifecycle
          .update(root, target, {
            force: options.force,
            latest: true,
            invocation,
          })
          .pipe(Effect.mapError(lifecycleError))
      : yield* lifecycle
          .update(root, target, {
            force: options.force,
            ref: chosen.ref,
            invocation,
          })
          .pipe(Effect.mapError(lifecycleError));

    return result;
  });

/** `sync` options; exactly one of `name` or `all` must be set. */
export interface SyncOptions {
  readonly name?: string | undefined;
  readonly all?: boolean | undefined;
  readonly invocation?: string | undefined;
}

/**
 * Materialize missing clones or repair local checkouts. Never writes the store.
 * @param scope - store scope
 * @param options - name xor all, plus invocation text
 * @returns one row per selected entry, or a usage/selection refusal
 */
export const sync = (
  scope: StoreScope,
  options: SyncOptions = {},
): Effect.Effect<Git.SyncResult, string, EngineDeps> =>
  Effect.gen(function* () {
    const lifecycle = yield* Git.GitLifecycle;
    const root = yield* rootOf(scope);

    return yield* lifecycle
      .sync(root, {
        name: options.name,
        all: options.all,
        invocation: options.invocation,
      })
      .pipe(Effect.mapError(lifecycleError));
  });

/** `status` options; no name means every entry. */
export interface StatusOptions {
  readonly name?: string | undefined;
  readonly fetch?: boolean | undefined;
  readonly invocation?: string | undefined;
}

/**
 * Report local clone state for one entry or every entry.
 * @param scope - store scope
 * @param options - optional name, `--fetch`, invocation text
 * @returns one row per selected entry plus the summary line
 */
export const status = (
  scope: StoreScope,
  options: StatusOptions = {},
): Effect.Effect<Git.StatusResult, string, EngineDeps> =>
  Effect.gen(function* () {
    const lifecycle = yield* Git.GitLifecycle;
    const root = yield* rootOf(scope);

    return yield* lifecycle
      .status(root, {
        name: options.name,
        fetch: options.fetch,
        invocation: options.invocation,
      })
      .pipe(Effect.mapError(lifecycleError));
  });

/** `remove` options. */
export interface RemoveOptions {
  readonly keepClone?: boolean | undefined;
  readonly invocation?: string | undefined;
}

/** One successful `remove` run. */
export interface RemoveResult {
  readonly kind: 'removed';
  readonly slug: string;
  readonly keptClone: boolean;
  readonly path: string;
  readonly message: string;
}

/**
 * Unregister one entry and, unless `--keep-clone`, a proven clean clone.
 * @param scope - store scope
 * @param name - entry slug
 * @param options - `--keep-clone` and invocation text
 * @returns the removal result
 */
export const remove = (
  scope: StoreScope,
  name: string,
  options: RemoveOptions = {},
): Effect.Effect<RemoveResult, string, EngineDeps> =>
  Effect.gen(function* () {
    const invocation = options.invocation ?? DEFAULT_INVOCATION;
    const bad = invalidName(name);

    if (bad !== undefined) return yield* Effect.fail(bad);
    const root = yield* rootOf(scope);
    const store = yield* ReferenceStore.ReferenceStore;
    const probe = yield* CloneProbe.CloneProbe;
    const fs = yield* FileSystem.FileSystem;
    const exists = yield* store.exists(root, name).pipe(Effect.mapError(storeError));

    if (!exists) return yield* Effect.fail(unknownReference(name, invocation));

    const decoded = yield* store.readOne(root, name).pipe(
      Effect.mapError((error) => `failed: ${error.reason}`),
      Effect.option,
    );

    const read = Option.getOrUndefined(decoded);
    const reference = read !== undefined && read.name === name ? read : undefined;
    const clone = Reference.clonePath(root, name);
    const relative = relativeClone(name);
    const keepClone = options.keepClone === true;

    if (!keepClone && reference !== undefined) {
      const observation = yield* probe.probe(root, reference);

      if (observation.dirtyError !== undefined) {
        return yield* Effect.fail(`failed ${name} status: ${observation.dirtyError}`);
      }

      if (observation.present) {
        if (!observation.isDirectory || !observation.gitWorkTree || !observation.matchesOrigin) {
          return yield* Effect.fail(
            `refused: ${name} at ${relative} is not a clone of ${reference.url}; rerun with --keep-clone to unregister and keep it`,
          );
        }

        if (observation.dirtyPaths > 0) {
          return yield* Effect.fail(
            `refused: ${name} clone is dirty (${observation.dirtyPaths} changed paths); rerun with --keep-clone to unregister and keep it`,
          );
        }
      }
    }

    // The clone now lives inside the entry, so keeping it means keeping the
    // directory and dropping only the committed files that register it.
    const preserveClone =
      (keepClone || reference === undefined) &&
      (yield* fs.exists(clone).pipe(Effect.orElseSucceed(() => false)));

    yield* store
      .remove(root, name, { keepClone: preserveClone })
      .pipe(
        Effect.mapError(
          (error) => `failed: could not remove ${Reference.entryPath(name)}: ${error.reason}`,
        ),
      );

    return {
      kind: 'removed',
      slug: name,
      keptClone: keepClone || reference === undefined,
      path: relative,
      message:
        reference === undefined
          ? `removed ${name} clone=kept (invalid entry)`
          : keepClone
            ? `removed ${name} clone=kept`
            : `removed ${name}`,
    };
  });

/**
 * Check the workspace scaffolding, registry, and packaged skills, repairing
 * unless `--check` is set. No clone is read, so zero-clone checkouts are fine.
 * @param root - workspace root
 * @param options - `--check` and the caller's invocation form
 * @returns one outcome per check plus the aggregate status
 */
export const doctor = (
  root: string,
  options: DoctorApp.DoctorOptions = {},
): Effect.Effect<DoctorApp.DoctorResult, string, EngineDeps> => DoctorApp.runDoctor(root, options);

/** File-backed services with their platform dependencies hidden. */
const NodeLive = Layer.merge(NodeFileSystem.layer, NodePath.layer);

const StoreLive = Layer.provide(ReferenceStore.Default, NodeLive);

/** Git over the Node child-process spawner, which needs the filesystem and path. */
const GitLive = Layer.provide(Git.Default, Layer.provide(NodeChildProcessSpawner.layer, NodeLive));

const ProbeLive = Layer.provide(CloneProbe.Default, Layer.mergeAll(GitLive, NodeLive));

const LifecycleLive = Layer.provide(
  Git.GitLifecycleDefault,
  Layer.mergeAll(GitLive, StoreLive, ProbeLive, NodeLive),
);

/** Every service the CLI's engines need, over the real filesystem and git. */
export const Live: Layer.Layer<EngineDeps> = Layer.mergeAll(
  NodeLive,
  StoreLive,
  GitLive,
  ProbeLive,
  LifecycleLive,
);
