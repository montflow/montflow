import {
  Crypto,
  Data,
  Effect,
  FileSystem,
  Option,
  Path,
  Predicate,
  Ref,
  Schema,
  type PlatformError,
  type Scope,
} from 'effect';
import { FallbackConfig } from '../fallback-config/index.js';
import { FallbackTrigger } from '../fallback-trigger/index.js';
import { ModelChain } from '../model-chain/index.js';

/** Store layout version this build understands. */
export const version = 1;

/** Directory segments under a workspace root. */
export const segments = ['.agents', '@montflow', 'model-fallback'] as const;

/** One reason a store document cannot be used, tied to the field that caused it. */
export interface Issue {
  readonly field: string;
  readonly message: string;
  /** Concrete next step, when one exists. */
  readonly fix?: string | undefined;
}

/** The configuration the plugin acts on. */
export interface Config {
  readonly chain: ReadonlyArray<ModelChain.Ref>;
  readonly triggers: ReadonlyArray<FallbackTrigger.Trigger>;
}

/** Where the configuration in force came from. */
export type Source = 'store' | 'options' | 'none';

/** The store file plus what it decoded to. */
export interface Snapshot {
  readonly path: string;
  readonly present: boolean;
  readonly source: Source;
  readonly config: Config;
  readonly issues: ReadonlyArray<Issue>;
  /** Legacy options are present but shadowed by a valid store. */
  readonly legacy: boolean;
}

/** The store document as read from disk, before precedence decisions. */
export interface Document {
  readonly present: boolean;
  readonly config: Config;
  readonly issues: ReadonlyArray<Issue>;
}

/** Store IO failures: unreadable or unwritable, not invalid content. */
export class StoreError extends Data.TaggedError('@montflow/ModelFallbackStoreError')<{
  readonly reason: string;
  /** True only for "the file is not there" (ENOENT/ENOTDIR); permission errors stay errors. */
  readonly absent?: boolean | undefined;
}> {}

/** The idle configuration: no chain, default triggers. */
export const idle: Config = { chain: [], triggers: FallbackTrigger.defaults };

const reasonOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/** Strip control characters so store content cannot forge log or terminal lines. */
export const plain = (value: string): string => value.replaceAll(/\p{Cc}/gu, ' ');

/** Store directory for a workspace root. */
export const directory = (root: string): Effect.Effect<string, never, Path.Path> =>
  Effect.gen(function* () {
    const path = yield* Path.Path;

    return path.join(root, ...segments);
  });

/** Store file for a workspace root. */
export const file = (root: string): Effect.Effect<string, never, Path.Path> =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const dir = yield* directory(root);

    return path.join(dir, 'config.json');
  });

const isString = Schema.is(Schema.String);

const isArray = Schema.is(Schema.Array(Schema.Unknown));

/** A JSON object, never an array; external values are decoded, never trusted. */
// eslint-disable-next-line anti-slop/no-unknown-parameters, anti-slop/no-unsafe-dictionary-type -- the store file is external JSON; this guard is its boundary.
const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  Schema.is(Schema.Record(Schema.String, Schema.Unknown))(value) && !isArray(value);

/** Parse one configured label, or none when it is not a valid reference. */
const parseEntry = (entry: string): Option.Option<ReadonlyArray<ModelChain.Ref>> =>
  Effect.try(() => ModelChain.parse([entry])).pipe(Effect.option, Effect.runSync);

/** Decoded document: the config plus every reason it is unusable. */
export interface Decoded {
  readonly config: Config;
  readonly issues: ReadonlyArray<Issue>;
}

/** Decode one raw document into a config plus every shape issue. */
export const decode = (
  // eslint-disable-next-line anti-slop/no-unknown-parameters -- the store file is external JSON; decode is its boundary.
  raw: unknown,
): Decoded => {
  const issues: Array<Issue> = [];

  if (!isJsonObject(raw)) {
    return {
      config: idle,
      issues: [
        {
          field: '$',
          message: 'expected a JSON object',
          fix: 'rewrite the file with mf model-fallback set',
        },
      ],
    };
  }

  const rawVersion = raw['version'];

  if (rawVersion !== undefined && rawVersion !== version) {
    issues.push({
      field: 'version',
      message: `expected ${version}`,
      fix: `set version to ${version} or delete the field`,
    });
  }

  const chain: Array<ModelChain.Ref> = [];
  const seen = new Set<string>();
  const rawChain = raw['chain'];

  if (!isArray(rawChain)) {
    issues.push({
      field: 'chain',
      message: 'expected an array of provider/model labels',
      fix: 'run mf model-fallback set --chain <provider/model>,...',
    });
  } else if (rawChain.length === 0) {
    issues.push({
      field: 'chain',
      message: 'chain must not be empty; delete the file to disable',
      fix: 'run mf model-fallback set --chain <provider/model>,...',
    });
  } else {
    for (const [index, entry] of rawChain.entries()) {
      const field = `chain[${index}]`;

      if (!isString(entry)) {
        issues.push({
          field,
          message: 'expected a provider/model label',
          fix: 'use provider/model or provider/model#variant',
        });
        continue;
      }

      const parsedEntry = parseEntry(entry);

      if (Option.isNone(parsedEntry)) {
        issues.push({
          field,
          message: `invalid model reference '${plain(entry)}'`,
          fix: 'use provider/model or provider/model#variant',
        });
        continue;
      }

      const [parsed] = parsedEntry.value;

      if (parsed === undefined) continue;
      const key = ModelChain.key(parsed);

      if (seen.has(key)) {
        issues.push({
          field,
          message: `duplicate model '${plain(key)}' in chain`,
          fix: 'remove the repeat',
        });
        continue;
      }

      seen.add(key);
      chain.push(parsed);
    }
  }

  const triggers: Array<FallbackTrigger.Trigger> = [];
  const rawTriggers = raw['triggers'];

  if (rawTriggers === undefined) {
    triggers.push(...FallbackTrigger.defaults);
  } else if (!isArray(rawTriggers)) {
    issues.push({
      field: 'triggers',
      message: 'expected an array of trigger names',
      fix: `use ${FallbackTrigger.all.join(', ')}`,
    });
  } else {
    for (const [index, entry] of rawTriggers.entries()) {
      const field = `triggers[${index}]`;

      if (!isString(entry)) {
        issues.push({
          field,
          message: 'expected a trigger name',
          fix: `use ${FallbackTrigger.all.join(', ')}`,
        });
        continue;
      }

      const trigger = FallbackTrigger.from(entry);

      if (trigger === undefined) {
        issues.push({
          field,
          message: `unknown trigger '${plain(entry)}'`,
          fix: `use one of ${FallbackTrigger.all.join(', ')}`,
        });
        continue;
      }

      if (!triggers.includes(trigger)) triggers.push(trigger);
    }
  }

  return {
    config: chain.length === 0 ? idle : { chain, triggers },
    issues,
  };
};

/** Errno code on a caught filesystem error, when it has one. */
const WithCode = Schema.Struct({ code: Schema.String });

const codeOf = (cause: unknown): string | undefined =>
  Schema.is(WithCode)(cause) ? cause.code : undefined;

/** The message of the Node error under a platform error, so messages match the old reads. */
const messageOf = (error: PlatformError.PlatformError): string =>
  reasonOf(Predicate.isTagged(error.reason, 'BadArgument') ? error : error.reason.cause);

/** The errno code of the Node error under a platform error, when it has one. */
const errnoOf = (error: PlatformError.PlatformError): string | undefined =>
  Predicate.isTagged(error.reason, 'BadArgument') ? undefined : codeOf(error.reason.cause);

const readText = (
  target: string,
): Effect.Effect<string | undefined, StoreError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.readFileString(target, 'utf8').pipe(
      Effect.mapError((error) => {
        const code = errnoOf(error);

        return new StoreError({
          reason: `Could not read ${target}: ${messageOf(error)}`,
          absent: code === 'ENOENT' || code === 'ENOTDIR',
        });
      }),
    );
  });

/**
 * Read the store document. Missing, unreadable, and malformed all become
 * shape issues rather than hard failures, so a valid legacy configuration can
 * still win and a running plugin keeps its chain.
 */
export const read = (
  root: string,
): Effect.Effect<Document, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const target = yield* file(root);

    const loaded = yield* readText(target).pipe(
      Effect.match({
        onFailure: (error) => ({
          ok: false as const,
          absent: error.absent === true,
          reason: error.reason,
        }),
        onSuccess: (text) => ({ ok: true as const, text }),
      }),
    );

    if (!loaded.ok && loaded.absent) {
      return { present: false, config: idle, issues: [] };
    }

    if (!loaded.ok) {
      return {
        present: true,
        config: idle,
        issues: [{ field: '$', message: plain(loaded.reason ?? 'unreadable store') }],
      };
    }

    const text = loaded.text;

    if (text === undefined) return { present: false, config: idle, issues: [] };

    const parsed = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json))(text).pipe(
      Effect.orElseSucceed(() => undefined),
    );

    if (parsed === undefined) {
      return {
        present: true,
        config: idle,
        issues: [
          {
            field: '$',
            message: 'file is not valid JSON',
            fix: 'fix the JSON by hand or delete the file',
          },
        ],
      };
    }

    return { present: true, ...decode(parsed) };
  });

/**
 * Resolve the configuration in force: a valid store wins, then the legacy
 * `opencode.jsonc` options, then idle. Store issues are always reported.
 */
export const resolve = (
  root: string,
  // eslint-disable-next-line anti-slop/no-unknown-parameters -- host plugin options arrive untyped; this is the boundary parse.
  options: unknown,
): Effect.Effect<Snapshot, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const legacy = yield* legacyConfig(options);

    return yield* resolveWith(root, legacy.config, legacy.issue);
  });

/** Legacy options decoding, using the same schema as the store so one source of truth decides validity. */
const legacyConfig = (
  // eslint-disable-next-line anti-slop/no-unknown-parameters -- host plugin options arrive untyped; this is the boundary parse.
  options: unknown,
): Effect.Effect<{ readonly config?: Config | undefined; readonly issue?: Issue | undefined }> =>
  Effect.gen(function* () {
    if (options === undefined) return {};

    return yield* FallbackConfig.decode(options).pipe(
      Effect.match({
        onFailure: (error) => ({
          issue: {
            field: 'options',
            message: plain(error.reason),
            fix: 'fix the opencode.jsonc options by hand, then run mf model-fallback migrate',
          },
        }),
        onSuccess: (config) => (config.chain.length === 0 ? {} : { config }),
      }),
    );
  });

/** Resolve against an already-decoded legacy configuration. */
export const resolveWith = (
  root: string,
  legacy: Config | undefined,
  legacyIssue?: Issue | undefined,
): Effect.Effect<Snapshot, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const target = yield* file(root);
    const store = yield* read(root);
    const valid = store.present && store.issues.length === 0;
    const issues = legacyIssue === undefined ? store.issues : [...store.issues, legacyIssue];

    if (valid) {
      return {
        path: target,
        present: true,
        source: 'store',
        config: store.config,
        issues: [],
        legacy: legacy !== undefined,
      };
    }

    if (legacy !== undefined && legacy.chain.length > 0) {
      return {
        path: target,
        present: store.present,
        source: 'options',
        config: legacy,
        issues,
        legacy: false,
      };
    }

    return {
      path: target,
      present: store.present,
      source: 'none',
      config: idle,
      issues,
      legacy: false,
    };
  });

/**
 * The configuration to keep after a store change. Issues mean the edit is
 * unusable, so the chain already in force stays; only a clean snapshot replaces
 * it. This is what stops one typo from silently disabling fallback.
 */
export const adopt = (current: Config, snapshot: Snapshot): Config =>
  snapshot.issues.length > 0 ? current : snapshot.config;

/** Serialize a store document, keeping keys this build does not understand. */
const serialize = (
  // eslint-disable-next-line anti-slop/no-unsafe-dictionary-type -- unknown keys are preserved verbatim; values are never interpreted here.
  base: Record<string, unknown>,
  config: Config,
): string => {
  const document = {
    ...base,
    version,
    chain: config.chain.map((ref) => ModelChain.label(ref)),
    triggers: config.triggers,
  };

  return `${Schema.encodeSync(Schema.fromJsonString(Schema.Json, { space: 2 }))(document)}\n`;
};

/**
 * Write the chain and triggers, preserving unknown top-level keys. Returns
 * `changed: false` when the bytes would not move. The temp file is unique, so
 * two writers cannot interleave through one shared name.
 */
export const write = (
  root: string,
  config: Config,
): Effect.Effect<
  { readonly path: string; readonly changed: boolean },
  StoreError,
  FileSystem.FileSystem | Path.Path | Crypto.Crypto
> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const crypto = yield* Crypto.Crypto;
    const target = yield* file(root);

    const existing =
      (yield* readText(target).pipe(
        Effect.catch((error) =>
          error.absent === true
            ? Effect.succeed<string | undefined>(undefined)
            : Effect.fail(error),
        ),
      )) ?? '';

    const base = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json))(
      existing.trim() === '' ? '{}' : existing,
    ).pipe(
      Effect.mapError(
        () => new StoreError({ reason: `${target} is not valid JSON; fix it before writing` }),
      ),
      Effect.map((parsed) => (isJsonObject(parsed) ? parsed : {})),
    );

    const text = serialize(base, config);

    if (text === existing) return { path: target, changed: false };

    const writeFailed = (cause: PlatformError.PlatformError) =>
      new StoreError({ reason: `Could not write ${target}: ${messageOf(cause)}` });

    const temporary = `${target}.${yield* crypto.randomUUIDv4.pipe(Effect.mapError(writeFailed))}.tmp`;

    yield* fs
      .makeDirectory(path.dirname(target), { recursive: true })
      .pipe(Effect.mapError(writeFailed));
    yield* fs.writeFileString(temporary, text, { mode: 0o600, flag: 'wx' }).pipe(
      Effect.mapError(writeFailed),
      Effect.andThen(fs.rename(temporary, target).pipe(Effect.mapError(writeFailed))),
      Effect.onError(() =>
        fs
          .remove(temporary, { force: true })
          .pipe(Effect.ignore({ log: 'Warn', message: `could not remove ${temporary}` })),
      ),
    );

    return { path: target, changed: true };
  });

/** Delete the store file. Removing an absent file reports `changed: false`. */
export const remove = (
  root: string,
): Effect.Effect<{ readonly changed: boolean }, StoreError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const target = yield* file(root);
    const present = yield* fs.exists(target).pipe(Effect.orElseSucceed(() => false));

    if (!present) return { changed: false };
    yield* fs
      .remove(target, { recursive: true, force: true })
      .pipe(
        Effect.mapError(
          (cause) => new StoreError({ reason: `Could not remove ${target}: ${messageOf(cause)}` }),
        ),
      );

    return { changed: true };
  });

/** Nearest existing ancestor of the store directory, ending at the workspace root. */
/**
 * Cheap change token for the store: size plus mtime, or `absent`. Polling this
 * is the only reliable option in the Bun host: `fs.watch` never reports
 * dot-named entries (`.agents`), and replacing the watched directory emits no
 * move event.
 */
export const changeToken = (
  root: string,
): Effect.Effect<string, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const target = yield* file(root);

    return yield* fs.stat(target).pipe(
      Effect.match({
        onFailure: () => 'absent',
        onSuccess: (info) =>
          `${info.size}:${Option.match(info.mtime, { onNone: () => 0, onSome: (date) => date.getTime() })}`,
      }),
    );
  });

/**
 * Watch for store changes and run `onChange` once per observed change. Scoped:
 * the poll fiber dies with the plugin. A one-second cadence is well below any
 * human edit loop and costs one stat call.
 */
export const watch = (
  root: string,
  onChange: Effect.Effect<void, never, FileSystem.FileSystem | Path.Path>,
): Effect.Effect<void, never, FileSystem.FileSystem | Path.Path | Scope.Scope> =>
  Effect.gen(function* () {
    const token = yield* Ref.make(yield* changeToken(root));
    yield* Effect.gen(function* () {
      yield* Effect.sleep('1 second');
      const next = yield* changeToken(root);
      const previous = yield* Ref.getAndSet(token, next);

      if (next !== previous) yield* onChange;
    }).pipe(Effect.forever, Effect.forkScoped, Effect.asVoid);
  });
