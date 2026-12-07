import { Data, Effect, FileSystem, Path, Predicate, Schema, type PlatformError } from 'effect';
import { applyEdits, modify, parse, type ParseError } from 'jsonc-parser';
import { FallbackConfig } from '../fallback-config/index.js';

/** Package spec the host matches in `plugins`; also the identity used to find the entry. */
export const packageName = '@montflow/model-fallback';

/** Indentation used when this module has to insert or reformat JSON. */
const formatting = { formattingOptions: { insertSpaces: true, tabSize: 2 } };

const PluginObject = Schema.Struct({
  package: Schema.String,
  options: Schema.optional(Schema.Unknown),
});

const PluginEntry = Schema.Union([Schema.String, PluginObject]);

const Document = Schema.Struct({
  plugins: Schema.optional(Schema.Array(PluginEntry)),
});

const isString = Schema.is(Schema.String);

/**
 * True when a plugin spec names this package. The host installs bare specs
 * from npm, so a development checkout is registered by absolute path instead;
 * the last path segment still identifies the package. A scoped npm name for
 * another owner (`@someone/model-fallback`) never matches.
 */
const isPathSpec = (spec: string): boolean =>
  spec.startsWith('/') || spec.startsWith('\\\\') || /^[A-Za-z]:[\\/]/u.test(spec);

const isOurs = (spec: string): boolean =>
  spec === packageName ||
  (isPathSpec(spec) &&
    spec
      .replace(/[/\\]+$/, '')
      .split(/[/\\]/)
      .at(-1) === 'model-fallback');

/** The plugin entry as it exists on disk, decoded. */
export interface Current {
  readonly path: string;
  readonly present: boolean;
  readonly config: FallbackConfig.Config;
}

/** A written configuration, plus whether the file actually changed. */
export interface Written {
  readonly path: string;
  readonly changed: boolean;
}

/** Configuration file problems: unreadable, unparsable, or a conflicting `plugins` value. */
export class FileError extends Data.TaggedError('@montflow/ModelFallbackFileError')<{
  readonly reason: string;
}> {}

const reasonOf = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause);

/** The message of the Node error under a platform error, so messages match the old reads. */
const messageOf = (error: PlatformError.PlatformError): string =>
  reasonOf(Predicate.isTagged(error.reason, 'BadArgument') ? error : error.reason.cause);

/** Candidate config files, in the host's resolution order. */
export const candidates = (cwd: string): Effect.Effect<ReadonlyArray<string>, never, Path.Path> =>
  Effect.gen(function* () {
    const path = yield* Path.Path;

    return [
      path.join(cwd, 'opencode.json'),
      path.join(cwd, 'opencode.jsonc'),
      path.join(cwd, '.opencode', 'opencode.json'),
      path.join(cwd, '.opencode', 'opencode.jsonc'),
    ];
  });

/** The file to read, or the one to create when none exists yet. */
export const locate = (
  cwd: string,
): Effect.Effect<string, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const all = yield* candidates(cwd);

    for (const file of all) {
      if (yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false))) return file;
    }

    return path.join(cwd, 'opencode.jsonc');
  });

const readText = (file: string): Effect.Effect<string, FileError, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs
      .readFileString(file, 'utf8')
      .pipe(
        Effect.mapError(
          (cause) => new FileError({ reason: `Could not read ${file}: ${messageOf(cause)}` }),
        ),
      );
  });

/** Decode the plugins array; `undefined` when the file has no `plugins` key. */
const parseDocument = (text: string, file: string) => {
  const errors: ParseError[] = [];
  const parsed = parse(text, errors, { allowTrailingComma: true });

  if (errors.length > 0) {
    throw new Error(`${file} is not valid JSONC (${errors.length} parse errors).`);
  }

  return Schema.decodeUnknownSync(Document)(parsed ?? {});
};

/** Position of this plugin's entry in `plugins`, or `-1`. */
const entryIndex = (plugins: ReadonlyArray<typeof PluginEntry.Type> | undefined): number =>
  plugins?.findIndex((entry) => isOurs(isString(entry) ? entry : entry.package)) ?? -1;

/** Decode this plugin's options for one `plugins` array. */
const entryConfig = (
  plugins: ReadonlyArray<typeof PluginEntry.Type> | undefined,
): Effect.Effect<FallbackConfig.Config, FileError> => {
  const index = entryIndex(plugins);
  const entry = index === -1 || plugins === undefined ? undefined : plugins[index];
  const options = entry === undefined || isString(entry) ? {} : (entry.options ?? {});

  return FallbackConfig.decode(options).pipe(
    Effect.catch((error) => Effect.fail(new FileError({ reason: error.reason }))),
  );
};

/** Read the workspace configuration and decode this plugin's options. */
export const read = (
  cwd: string,
): Effect.Effect<Current, FileError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = yield* locate(cwd);

    if (!(yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false)))) {
      return { path: file, present: false, config: FallbackConfig.idle };
    }

    const text = yield* readText(file);

    const document = yield* Effect.try({
      try: () => parseDocument(text, file),
      catch: (cause) => new FileError({ reason: reasonOf(cause) }),
    });

    const config = yield* entryConfig(document.plugins);

    return { path: file, present: true, config };
  });

const writeText = (
  file: string,
  text: string,
): Effect.Effect<void, FileError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const writeFailed = (cause: PlatformError.PlatformError) =>
      new FileError({ reason: `Could not write ${file}: ${messageOf(cause)}` });

    const temporary = `${file}.tmp`;

    yield* fs
      .makeDirectory(path.dirname(file), { recursive: true })
      .pipe(Effect.mapError(writeFailed));
    yield* fs
      .writeFileString(temporary, text.endsWith('\n') ? text : `${text}\n`, { mode: 0o600 })
      .pipe(Effect.mapError(writeFailed));
    yield* fs.rename(temporary, file).pipe(Effect.mapError(writeFailed));
  });

/** Drop the options block from this plugin's entry, keeping the entry itself. */
export const clearOptions = (
  cwd: string,
): Effect.Effect<Written, FileError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = yield* locate(cwd);

    if (!(yield* fs.exists(file).pipe(Effect.orElseSucceed(() => false)))) {
      return { path: file, changed: false };
    }

    const text = yield* readText(file);

    const document = yield* Effect.try({
      try: () => parseDocument(text, file),
      catch: (cause) => new FileError({ reason: reasonOf(cause) }),
    });

    const index = entryIndex(document.plugins);

    const entry =
      index === -1 || document.plugins === undefined ? undefined : document.plugins[index];

    if (index === -1 || entry === undefined || isString(entry) || entry.options === undefined) {
      return { path: file, changed: false };
    }

    const next = applyEdits(
      text,
      modify(text, ['plugins', index, 'options'], undefined, formatting),
    );

    yield* writeText(file, next);

    return { path: file, changed: true };
  });
