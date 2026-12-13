import { Effect, FileSystem, Option, Path, Schema, Stream } from 'effect';
import { ChildProcess, type ChildProcessSpawner } from 'effect/process';
import {
  bunGlobalRoot,
  type LoaderServices,
  npmGlobalRoot,
  resolvePackageManifest,
} from '../loader/lazy-load.ts';
import { DOMAINS, type DomainId, type DomainSpec, resolveDomain } from '../registry/domains.ts';

export type PackageManager = 'bun' | 'npm';

export type InstallScope = 'local' | 'global';

export interface CommandInvocation {
  readonly command: PackageManager;
  readonly args: ReadonlyArray<string>;
  readonly cwd: string;
}

export interface CommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
}

export type CommandRunner = (
  invocation: CommandInvocation,
) => Effect.Effect<CommandResult, string, ChildProcessSpawner.ChildProcessSpawner>;

export interface DomainInstallInfo {
  readonly id: DomainId;
  readonly packageName: string;
  readonly description: string;
  readonly installed: boolean;
  readonly version: string | undefined;
  readonly scope: 'local' | 'global' | 'workspace' | undefined;
  readonly location: string | undefined;
}

export interface PackagesStatus {
  readonly packageManager: PackageManager;
  readonly scope: InstallScope;
  readonly dir: string;
  readonly installedCount: number;
  readonly totalCount: number;
  readonly domains: ReadonlyArray<DomainInstallInfo>;
}

export interface MutationResult {
  readonly action: 'install' | 'remove';
  readonly packageManager: PackageManager;
  readonly scope: InstallScope;
  readonly packages: ReadonlyArray<string>;
  readonly invocation: CommandInvocation;
  readonly stdout: string;
  readonly stderr: string;
}

export type DomainProbe = (
  spec: DomainSpec,
  dir: string,
) => Effect.Effect<DomainInstallInfo, never, LoaderServices>;

const PackageManifest = Schema.Struct({
  version: Schema.String,
});

const decodeManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(PackageManifest));

export const parsePackageManager = (
  value: string | undefined,
): Effect.Effect<PackageManager | undefined, string> => {
  if (value === undefined || value === '') return Effect.succeed(undefined);

  if (value === 'bun' || value === 'npm') return Effect.succeed(value);

  return Effect.fail(`Unknown package manager '${value}'. Expected 'bun' or 'npm'.`);
};

/**
 * Resolve one or more domain targets (positional or comma-separated, short id,
 * scoped package name, or `all`) to their `DomainSpec`s.
 */
export const resolveTargets = (
  inputs: ReadonlyArray<string>,
): Effect.Effect<ReadonlyArray<DomainSpec>, string> =>
  Effect.gen(function* () {
    const tokens = inputs.flatMap((entry) =>
      entry.split(',').flatMap((token) => {
        const trimmed = token.trim();

        return trimmed === '' ? [] : [trimmed];
      }),
    );

    if (tokens.length === 0) {
      return yield* Effect.fail(
        `No packages specified. Pass one or more domains (${DOMAINS.map((d) => d.id).join(', ')}) or 'all'.`,
      );
    }

    const resolved: Array<DomainSpec> = [];
    const seen = new Set<DomainId>();

    for (const token of tokens) {
      if (token === 'all') continue;
      const spec = resolveDomain(token);

      if (spec === undefined) {
        return yield* Effect.fail(
          `Unknown Montflow package '${token}'. Valid packages: ${DOMAINS.map((d) => d.id).join(', ')}, all.`,
        );
      }

      if (!seen.has(spec.id)) {
        seen.add(spec.id);
        resolved.push(spec);
      }
    }

    return tokens.includes('all') ? DOMAINS : resolved;
  });

const checkBinaryOnPath = (
  binary: PackageManager,
): Effect.Effect<boolean, never, ChildProcessSpawner.ChildProcessSpawner> =>
  Effect.gen(function* () {
    const handle = yield* ChildProcess.make(binary, ['--version'], {
      stdout: 'ignore',
      stderr: 'ignore',
    });

    const code = yield* handle.exitCode;

    return code === 0;
  }).pipe(
    Effect.scoped,
    Effect.orElseSucceed(() => false),
  );

const PackageManagerField = Schema.fromJsonString(
  Schema.Struct({ packageManager: Schema.optionalKey(Schema.String) }),
);

/**
 * Auto-detect package manager:
 * 1. Explicit `--pm`
 * 2. `bun.lock` or `bun.lockb` in `dir` -> `bun`
 * 3. `package-lock.json` in `dir` -> `npm`
 * 4. `packageManager` in `dir/package.json` naming bun or npm
 * 5. `bun` available on PATH -> `bun`
 * 6. Fallback -> `npm`
 */
export const detectPackageManager = (
  dir: string,
  explicit?: PackageManager,
  isBunAvailable?: () => Effect.Effect<boolean, never, ChildProcessSpawner.ChildProcessSpawner>,
): Effect.Effect<
  PackageManager,
  never,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    if (explicit !== undefined) return explicit;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const hasBunLock = yield* fs
      .exists(path.join(dir, 'bun.lock'))
      .pipe(Effect.orElseSucceed(() => false));

    if (hasBunLock) return 'bun';

    const hasBunLockb = yield* fs
      .exists(path.join(dir, 'bun.lockb'))
      .pipe(Effect.orElseSucceed(() => false));

    if (hasBunLockb) return 'bun';

    const hasNpmLock = yield* fs
      .exists(path.join(dir, 'package-lock.json'))
      .pipe(Effect.orElseSucceed(() => false));

    if (hasNpmLock) return 'npm';

    const { packageManager } = yield* fs.readFileString(path.join(dir, 'package.json')).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(PackageManagerField)),
      Effect.orElseSucceed(() => ({ packageManager: undefined })),
    );

    const named = packageManager?.split('@')[0];

    if (named === 'bun' || named === 'npm') return named;

    const probeBun = isBunAvailable ?? (() => checkBinaryOnPath('bun'));
    const bunOnPath = yield* probeBun();

    return bunOnPath ? 'bun' : 'npm';
  });

export const buildInstallCommand = (
  pm: PackageManager,
  scope: InstallScope,
  packageNames: ReadonlyArray<string>,
  cwd: string,
): CommandInvocation => ({
  command: pm,
  args:
    pm === 'bun'
      ? scope === 'global'
        ? ['add', '--global', ...packageNames]
        : ['add', ...packageNames]
      : scope === 'global'
        ? ['install', '--global', ...packageNames]
        : ['install', ...packageNames],
  cwd,
});

export const buildRemoveCommand = (
  pm: PackageManager,
  scope: InstallScope,
  packageNames: ReadonlyArray<string>,
  cwd: string,
): CommandInvocation => ({
  command: pm,
  args:
    pm === 'bun'
      ? scope === 'global'
        ? ['remove', '--global', ...packageNames]
        : ['remove', ...packageNames]
      : scope === 'global'
        ? ['uninstall', '--global', ...packageNames]
        : ['uninstall', ...packageNames],
  cwd,
});

export const defaultCommandRunner: CommandRunner = (invocation) =>
  Effect.gen(function* () {
    const handle = yield* ChildProcess.make(invocation.command, invocation.args, {
      cwd: invocation.cwd,
      stdout: 'pipe',
      stderr: 'pipe',
    });

    const [stdout, stderr, exitCode] = yield* Effect.all(
      [
        handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
        handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
        handle.exitCode,
      ],
      { concurrency: 'unbounded' },
    );

    return { exitCode, stdout, stderr };
  }).pipe(
    Effect.scoped,
    Effect.mapError(
      (error) =>
        `Failed to run \`${invocation.command} ${invocation.args.join(' ')}\`: ${String(error)}`,
    ),
  );

const readVersionFromManifest = (
  manifestPath: string,
): Effect.Effect<string | undefined, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const raw = yield* fs.readFileString(manifestPath);
    const parsed = yield* decodeManifest(raw);

    return parsed.version;
  }).pipe(Effect.orElseSucceed(() => undefined));

const probeDomain = (
  spec: DomainSpec,
  dir: string,
  npmRoot: string | undefined,
): ReturnType<DomainProbe> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const local = yield* resolvePackageManifest(
      path.resolve(dir, 'package.json'),
      spec.packageName,
    );

    const bunRoot = yield* bunGlobalRoot;

    const global = yield* Effect.findFirst(
      npmRoot === undefined ? [bunRoot] : [bunRoot, npmRoot],
      (root) =>
        fs
          .exists(path.join(root, spec.packageName, 'package.json'))
          .pipe(Effect.orElseSucceed(() => false)),
    ).pipe(Effect.map(Option.getOrUndefined));

    // Kept as the raw import.meta.url string, as before the port (see report).
    const ambient = yield* resolvePackageManifest(import.meta.url, spec.packageName);

    const manifest =
      local ??
      (global === undefined ? ambient : path.join(global, spec.packageName, 'package.json'));

    return {
      id: spec.id,
      packageName: spec.packageName,
      description: spec.description,
      installed: manifest !== undefined,
      version: manifest === undefined ? undefined : yield* readVersionFromManifest(manifest),
      scope:
        local !== undefined
          ? 'local'
          : global !== undefined
            ? 'global'
            : ambient !== undefined
              ? 'workspace'
              : undefined,
      location: manifest === undefined ? undefined : path.dirname(manifest),
    };
  });

export const defaultDomainProbe: DomainProbe = (spec, dir) =>
  npmGlobalRoot().pipe(Effect.flatMap((npmRoot) => probeDomain(spec, dir, npmRoot)));

export const listDomains = (
  dir: string,
  probe?: DomainProbe,
): Effect.Effect<ReadonlyArray<DomainInstallInfo>, never, LoaderServices> =>
  Effect.gen(function* () {
    const npmRoot = probe === undefined ? yield* npmGlobalRoot() : undefined;

    return yield* Effect.forEach(
      DOMAINS,
      (spec) => probe?.(spec, dir) ?? probeDomain(spec, dir, npmRoot),
    );
  });

export interface StatusOptions {
  readonly pm?: PackageManager | undefined;
  readonly global?: boolean | undefined;
  readonly probe?: DomainProbe | undefined;
  readonly isBunAvailable?:
    | (() => Effect.Effect<boolean, never, ChildProcessSpawner.ChildProcessSpawner>)
    | undefined;
}

export const status = (
  dir: string,
  options?: StatusOptions,
): Effect.Effect<
  PackagesStatus,
  never,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const packageManager = yield* detectPackageManager(dir, options?.pm, options?.isBunAvailable);
    const scope: InstallScope = options?.global ? 'global' : 'local';
    const domains = yield* listDomains(dir, options?.probe);
    const installedCount = domains.filter((entry) => entry.installed).length;

    return {
      packageManager,
      scope,
      dir,
      installedCount,
      totalCount: domains.length,
      domains,
    };
  });

export interface MutationOptions {
  readonly pm?: PackageManager | undefined;
  readonly global?: boolean | undefined;
  readonly runner?: CommandRunner | undefined;
  readonly isBunAvailable?:
    | (() => Effect.Effect<boolean, never, ChildProcessSpawner.ChildProcessSpawner>)
    | undefined;
}

const runMutation = (
  action: 'install' | 'remove',
  dir: string,
  names: ReadonlyArray<string>,
  options?: MutationOptions,
): Effect.Effect<
  MutationResult,
  string,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> =>
  Effect.gen(function* () {
    const targets = yield* resolveTargets(names);
    const packageManager = yield* detectPackageManager(dir, options?.pm, options?.isBunAvailable);
    const scope: InstallScope = options?.global ? 'global' : 'local';
    const packageNames = targets.map((target) => target.packageName);

    const invocation =
      action === 'install'
        ? buildInstallCommand(packageManager, scope, packageNames, dir)
        : buildRemoveCommand(packageManager, scope, packageNames, dir);

    const runner = options?.runner ?? defaultCommandRunner;
    const outcome = yield* runner(invocation);

    if (outcome.exitCode !== 0) {
      const detail = outcome.stderr.trim() || outcome.stdout.trim();

      return yield* Effect.fail(
        `Command \`${invocation.command} ${invocation.args.join(' ')}\` exited with code ${outcome.exitCode}${detail === '' ? '' : `:\n${detail}`}`,
      );
    }

    return {
      action,
      packageManager,
      scope,
      packages: packageNames,
      invocation,
      stdout: outcome.stdout,
      stderr: outcome.stderr,
    };
  });

export const install = (
  dir: string,
  names: ReadonlyArray<string>,
  options?: MutationOptions,
): Effect.Effect<
  MutationResult,
  string,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> => runMutation('install', dir, names, options);

export const remove = (
  dir: string,
  names: ReadonlyArray<string>,
  options?: MutationOptions,
): Effect.Effect<
  MutationResult,
  string,
  FileSystem.FileSystem | Path.Path | ChildProcessSpawner.ChildProcessSpawner
> => runMutation('remove', dir, names, options);
