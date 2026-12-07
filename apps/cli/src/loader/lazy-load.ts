import { Data, Effect, Result } from 'effect';
// oxlint-disable-next-line montflow/no-node-platform-imports -- guard createRequire against missing node_modules so Bun never triggers auto-install.
import { existsSync } from 'node:fs';
// oxlint-disable-next-line montflow/no-node-platform-imports -- dynamic package resolution at the CLI composition root requires Node's createRequire.
import { createRequire } from 'node:module';
// oxlint-disable-next-line montflow/no-node-platform-imports -- global store fallback locates ~/.bun/install/global relative to os.homedir().
import { homedir } from 'node:os';
// oxlint-disable-next-line montflow/no-node-platform-imports -- path joining for createRequire anchor files at the composition root.
import { dirname, join } from 'node:path';
// oxlint-disable-next-line montflow/no-node-platform-imports -- dynamic import() of resolved filesystem paths requires file:// URLs.
import { pathToFileURL } from 'node:url';
import { type DomainId, resolveDomain } from '../registry/domains.ts';

export class MissingDomainPackageError extends Data.TaggedError('MissingDomainPackageError')<{
  readonly domain: DomainId;
  readonly packageName: string;
  readonly installCommand: string;
}> {
  override get message(): string {
    return `Package ${this.packageName} is not installed (required by \`mf ${this.domain}\`).\nInstall it with:\n  ${this.installCommand}`;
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

export interface ResolveDomainOptions<P> {
  readonly importer?: ModuleImporter<P> | undefined;
  readonly specifiers?: ((packageName: string, cwd: string) => ReadonlyArray<string>) | undefined;
}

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

export const hasPackageInNodeModules = (rootDir: string, packageName: string): boolean => {
  const parts = packageName.split('/');
  let current = rootDir;
  for (;;) {
    if (existsSync(join(current, 'node_modules', ...parts))) {
      return true;
    }
    const parent = dirname(current);
    if (parent === current) return false;
    current = parent;
  }
};

const tryResolveFromAnchor = (anchorFile: string, packageName: string): string | undefined => {
  if (!hasPackageInNodeModules(dirname(anchorFile), packageName)) {
    return undefined;
  }
  try {
    const req = createRequire(anchorFile);
    const resolved = req.resolve(packageName);
    return pathToFileURL(resolved).href;
  } catch {
    return undefined;
  }
};

/**
 * Candidate import specifiers in resolution order:
 * 1. Local project `node_modules` relative to `cwd`
 * 2. Bare package specifier (workspace monorepo / sibling global install)
 * 3. Global bun store (`~/.bun/install/global/node_modules`)
 */
export const defaultSpecifiers = (packageName: string, cwd: string): ReadonlyArray<string> => {
  const candidates: Array<string> = [];
  const localHref = tryResolveFromAnchor(join(cwd, 'package.json'), packageName);
  if (localHref !== undefined) {
    candidates.push(localHref);
  }
  candidates.push(packageName);
  const globalBunHref = tryResolveFromAnchor(
    join(homedir(), '.bun', 'install', 'global', 'package.json'),
    packageName,
  );
  if (globalBunHref !== undefined && !candidates.includes(globalBunHref)) {
    candidates.push(globalBunHref);
  }
  return candidates;
};

const defaultImport = <P>(specifier: string): Promise<P> =>
  // SAFETY: dynamic import of a known @montflow/* domain package is typed by the caller's `import type` contract.
  import(specifier) as Promise<P>;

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
): Effect.Effect<P, MissingDomainPackageError | DomainLoadError> =>
  Effect.gen(function* () {
    const spec = resolveDomain(packageName);
    const domain: DomainId = spec?.id ?? 'skills';
    const canonicalPackage = spec?.packageName ?? packageName;
    const importer: ModuleImporter<P> = options?.importer ?? defaultImport;
    const getSpecifiers =
      options?.specifiers ??
      (options?.importer !== undefined ? (pkg: string) => [pkg] : defaultSpecifiers);
    const candidates = getSpecifiers(canonicalPackage, cwd);

    for (const candidate of candidates) {
      const attempt = yield* Effect.tryPromise({
        try: () => importer(candidate),
        catch: (error) => (error instanceof Error ? error : new Error(String(error))),
      }).pipe(Effect.result);

      if (Result.isSuccess(attempt)) {
        return attempt.success;
      }

      if (!isModuleNotFoundCause(attempt.failure)) {
        return yield* Effect.fail(
          new DomainLoadError({
            domain,
            packageName: canonicalPackage,
            reason: attempt.failure.message,
          }),
        );
      }
    }

    return yield* Effect.fail(
      new MissingDomainPackageError({
        domain,
        packageName: canonicalPackage,
        installCommand: `mf packages install ${domain}`,
      }),
    );
  });
