import {
  Config,
  Data,
  Duration,
  Effect,
  FileSystem,
  Option,
  Path,
  Predicate,
  Result,
  Schema,
  Stream,
} from 'effect';
import { ChildProcess, type ChildProcessSpawner } from 'effect/process';
import { type DomainId, resolveDomain } from '../registry/domains.ts';

export type LoaderServices =
  | FileSystem.FileSystem
  | Path.Path
  | ChildProcessSpawner.ChildProcessSpawner;

export class MissingDomainPackageError extends Data.TaggedError('MissingDomainPackageError')<{
  readonly domain: DomainId;
  readonly packageName: string;
  readonly installHint: string;
}> {
  override get message(): string {
    return `Package ${this.packageName} is not installed (required by \`mf ${this.domain}\`).\n${this.installHint}`;
  }
}

export class DomainLoadError extends Data.TaggedError('DomainLoadError')<{
  readonly domain: DomainId;
  readonly packageName: string;
  readonly reason: string;
}> {
  override get message(): string {
    return `Failed to load ${this.packageName} for \`mf ${this.domain}\`: ${this.reason}`;
  }
}

export type ModuleImporter<P> = (specifier: string) => Promise<P>;

export type SpecifierResolver = (
  packageName: string,
  cwd: string,
) => Effect.Effect<ReadonlyArray<string>, never, LoaderServices>;

export interface ResolveDomainOptions<P> {
  readonly importer?: ModuleImporter<P> | undefined;
  readonly specifiers?: SpecifierResolver | undefined;
}

type ExportTarget = string | { readonly [condition: string]: ExportTarget };

const ExportTarget: Schema.Codec<ExportTarget> = Schema.Union([
  Schema.String,
  Schema.Record(
    Schema.String,
    Schema.suspend((): Schema.Codec<ExportTarget> => ExportTarget),
  ),
]);

const PackageJson = Schema.fromJsonString(
  Schema.Struct({
    main: Schema.optionalKey(Schema.String),
    exports: Schema.optionalKey(ExportTarget),
  }),
);

type PackageJson = typeof PackageJson.Type;

// Conditions this loader accepts, matched in the manifest's own key order (the
// Node resolution rule). `bun` comes first so a checkout resolves to source.
const ENTRY_CONDITIONS: ReadonlySet<string> = new Set(['bun', 'import', 'node', 'default']);

const isSubpathMap = (exports: { readonly [key: string]: ExportTarget }): boolean =>
  Object.keys(exports).some((key) => key.startsWith('.'));

const pickTarget = (target: ExportTarget): string | undefined => {
  if (Predicate.isString(target)) return target;

  for (const [condition, value] of Object.entries(target)) {
    if (!ENTRY_CONDITIONS.has(condition)) continue;

    const picked = pickTarget(value);

    if (picked !== undefined) return picked;
  }

  return undefined;
};

const packageEntry = (manifest: PackageJson): string | undefined => {
  if (manifest.exports === undefined) return manifest.main ?? 'index.js';

  const { exports } = manifest;

  if (Predicate.isString(exports)) return exports;

  const root = isSubpathMap(exports) ? exports['.'] : exports;

  return root === undefined ? undefined : pickTarget(root);
};

/** Mirrors Node: `./package.json` is only addressable when `exports` allows it. */
export const exportsManifest = (manifest: PackageJson): boolean => {
  const { exports } = manifest;

  if (exports === undefined) return true;

  if (Predicate.isString(exports) || !isSubpathMap(exports)) return false;

  return './package.json' in exports || './*' in exports;
};

const readManifest = (
  manifestPath: string,
): Effect.Effect<PackageJson | undefined, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const raw = yield* fs.readFileString(manifestPath);

    return yield* Schema.decodeUnknownEffect(PackageJson)(raw);
  }).pipe(Effect.orElseSucceed(() => undefined));

/**
 * Nearest `node_modules/<packageName>` with a `package.json`, walking up from
 * the directory of `anchorFile`.
 */
export const findPackageDir = (
  anchorFile: string,
  packageName: string,
): Effect.Effect<string | undefined, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const parts = packageName.split('/');
    let current = path.dirname(anchorFile);

    for (;;) {
      const packageDir = path.join(current, 'node_modules', ...parts);

      const hasManifest = yield* fs
        .exists(path.join(packageDir, 'package.json'))
        .pipe(Effect.orElseSucceed(() => false));

      if (hasManifest) return packageDir;

      const parent = path.dirname(current);

      if (parent === current) return undefined;
      current = parent;
    }
  });

/** Realpath of the package's `package.json`, or undefined when it is not resolvable. */
export const resolvePackageManifest = (
  anchorFile: string,
  packageName: string,
): Effect.Effect<string | undefined, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const packageDir = yield* findPackageDir(anchorFile, packageName);

    if (packageDir === undefined) return undefined;

    const manifestPath = path.join(packageDir, 'package.json');
    const manifest = yield* readManifest(manifestPath);

    if (manifest === undefined || !exportsManifest(manifest)) return undefined;

    return yield* fs.realPath(manifestPath);
  }).pipe(Effect.orElseSucceed(() => undefined));

/** `file://` href of the package's entry module, or undefined when it is not resolvable. */
const resolveEntryHref = (
  anchorFile: string,
  packageName: string,
): Effect.Effect<string | undefined, never, LoaderServices> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const packageDir = yield* findPackageDir(anchorFile, packageName);

    if (packageDir === undefined) return undefined;

    const manifest = yield* readManifest(path.join(packageDir, 'package.json'));
    const entry = manifest === undefined ? undefined : packageEntry(manifest);

    if (entry === undefined) return undefined;

    const resolved = yield* fs.realPath(path.join(packageDir, entry));
    const url = yield* path.toFileUrl(resolved);

    return url.href;
  }).pipe(Effect.orElseSucceed(() => undefined));

const isModuleNotFoundCause = (cause: Error): boolean => {
  if (
    'code' in cause &&
    (cause.code === 'ERR_MODULE_NOT_FOUND' || cause.code === 'MODULE_NOT_FOUND')
  ) {
    return true;
  }

  return (
    cause.message.includes('ERR_MODULE_NOT_FOUND') ||
    cause.message.includes('Cannot find module') ||
    cause.message.includes('Cannot find package')
  );
};

const homeDirectory: Effect.Effect<string> = Config.String('HOME').pipe(
  Config.orElse(() => Config.String('USERPROFILE')),
  Effect.orElseSucceed(() => ''),
);

export const bunGlobalRoot: Effect.Effect<string, never, Path.Path> = Effect.gen(function* () {
  const path = yield* Path.Path;
  const home = yield* homeDirectory;

  return path.join(home, '.bun', 'install', 'global', 'node_modules');
});

/** Global npm root from `npm root --global`, or undefined when npm is unavailable or slow. */
export const npmGlobalRoot = (): Effect.Effect<
  string | undefined,
  never,
  ChildProcessSpawner.ChildProcessSpawner | Path.Path
> =>
  Effect.gen(function* () {
    const path = yield* Path.Path;

    const handle = yield* ChildProcess.make('npm', ['root', '--global'], {
      stdout: 'pipe',
      stderr: 'ignore',
      shell: process.platform === 'win32',
    });

    const stdout = yield* handle.stdout.pipe(Stream.decodeText(), Stream.mkString);
    const exitCode = yield* handle.exitCode;
    const root = stdout.trim();

    return exitCode === 0 && path.isAbsolute(root) ? root : undefined;
  }).pipe(
    Effect.scoped,
    Effect.timeout(Duration.millis(2_000)),
    Effect.orElseSucceed(() => undefined),
  );

/**
 * Candidate import specifiers in resolution order:
 * 1. Local project `node_modules` relative to `cwd`
 * 2. Bare package specifier (workspace monorepo / sibling global install)
 * 3. Global bun store (`~/.bun/install/global/node_modules`)
 */
export const defaultSpecifiers = (
  packageName: string,
  cwd: string,
): Effect.Effect<ReadonlyArray<string>, never, LoaderServices> =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const candidates: Array<string> = [];
    const localHref = yield* resolveEntryHref(path.resolve(cwd, 'package.json'), packageName);

    if (localHref !== undefined) {
      candidates.push(localHref);
    }

    candidates.push(packageName);

    const globalRoot = yield* bunGlobalRoot;

    const globalBunHref = yield* resolveEntryHref(
      path.join(globalRoot, '..', 'package.json'),
      packageName,
    );

    if (globalBunHref !== undefined && !candidates.includes(globalBunHref)) {
      candidates.push(globalBunHref);
    }

    return candidates;
  });

/** Npm global candidate, consulted only after every default specifier failed to import. */
const npmFallbackSpecifiers = (
  packageName: string,
  tried: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<string>, never, LoaderServices> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const npmRoot = yield* npmGlobalRoot();

    if (npmRoot === undefined) return [];

    const hasPackage = yield* fs
      .exists(path.join(npmRoot, packageName))
      .pipe(Effect.orElseSucceed(() => false));

    if (!hasPackage) return [];

    const href = yield* resolveEntryHref(path.join(npmRoot, '..', 'package.json'), packageName);

    return href !== undefined && !tried.includes(href) ? [href] : [];
  });

const defaultImport = <P>(specifier: string): Promise<P> =>
  // SAFETY: dynamic import of a known @montflow/* domain package is typed by the caller's `import type` contract.
  import(specifier) as Promise<P>;

const attemptImport = <P>(importer: ModuleImporter<P>, candidate: string) =>
  Effect.tryPromise({
    try: () => importer(candidate),
    catch: (error) => (error instanceof Error ? error : new Error(String(error))),
  }).pipe(Effect.result);

const loadFirst = <P>(
  importer: ModuleImporter<P>,
  candidates: ReadonlyArray<string>,
  domain: DomainId,
  packageName: string,
): Effect.Effect<Option.Option<P>, DomainLoadError> =>
  Effect.gen(function* () {
    for (const candidate of candidates) {
      const attempt = yield* attemptImport(importer, candidate);

      if (Result.isSuccess(attempt)) {
        return Option.some(attempt.success);
      }

      if (!isModuleNotFoundCause(attempt.failure)) {
        return yield* Effect.fail(
          new DomainLoadError({
            domain,
            packageName,
            reason: attempt.failure.message,
          }),
        );
      }
    }

    return Option.none();
  });

/**
 * Lazy-load a Montflow domain package at runtime.
 *
 * When a custom `importer` is injected (e.g. in tests) and `specifiers` is not
 * explicitly provided, resolution tries only `[packageName]` so the test stays
 * isolated from the ambient workspace `node_modules`.
 */
export const resolveDomainPackage = <P>(
  packageName: string,
  cwd: string,
  options?: ResolveDomainOptions<P>,
): Effect.Effect<P, MissingDomainPackageError | DomainLoadError, LoaderServices> =>
  Effect.gen(function* () {
    const spec = resolveDomain(packageName);
    const domain: DomainId = spec?.id ?? 'skills';
    const canonicalPackage = spec?.packageName ?? packageName;
    const importer: ModuleImporter<P> = options?.importer ?? defaultImport;

    const getSpecifiers: SpecifierResolver =
      options?.specifiers ??
      (options?.importer !== undefined ? (pkg) => Effect.succeed([pkg]) : defaultSpecifiers);

    const primary = yield* getSpecifiers(canonicalPackage, cwd);
    const loaded = yield* loadFirst(importer, primary, domain, canonicalPackage);

    if (Option.isSome(loaded)) return loaded.value;

    // The npm root spawns a process, so it is consulted only after the default candidates fail.
    if (options?.specifiers === undefined && options?.importer === undefined) {
      const fallback = yield* npmFallbackSpecifiers(canonicalPackage, primary);
      const fallbackLoaded = yield* loadFirst(importer, fallback, domain, canonicalPackage);

      if (Option.isSome(fallbackLoaded)) return fallbackLoaded.value;
    }

    return yield* Effect.fail(
      new MissingDomainPackageError({
        domain,
        packageName: canonicalPackage,
        installHint: spec?.checkoutOnly
          ? `Run \`mf ${domain}\` from a Montflow checkout with workspace dependencies installed.`
          : `Install it with:\n  mf packages install ${domain}`,
      }),
    );
  });
