import { Effect, FileSystem, Path, Schema, Stream } from 'effect';
import { ChildProcess, type ChildProcessSpawner } from 'effect/process';
// oxlint-disable-next-line montflow/no-node-platform-imports -- inspecting installed package locations across local/workspace/global requires createRequire.
import { createRequire } from 'node:module';
// oxlint-disable-next-line montflow/no-node-platform-imports -- global bun store probe locates ~/.bun/install/global relative to os.homedir().
import { homedir } from 'node:os';
// oxlint-disable-next-line montflow/no-node-platform-imports -- dirname for createRequire node_modules guard at the composition root.
import { dirname } from 'node:path';
import { hasPackageInNodeModules } from '../loader/lazy-load.ts';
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
) => Effect.Effect<DomainInstallInfo, never, FileSystem.FileSystem | Path.Path>;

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
    const tokens = inputs
      .flatMap((entry) => entry.split(','))
      .map((token) => token.trim())
      .filter((token) => token !== '');

    if (tokens.length === 0) {
      return yield* Effect.fail(
        `No packages specified. Pass one or more domains (${DOMAINS.map((d) => d.id).join(', ')}) or 'all'.`,
      );
    }

    if (tokens.includes('all')) {
      return DOMAINS;
    }

    const resolved: Array<DomainSpec> = [];
    const seen = new Set<DomainId>();
    for (const token of tokens) {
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
    return resolved;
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

/**
 * Auto-detect package manager:
 * 1. Explicit `--pm`
 * 2. `bun.lock` or `bun.lockb` in `dir` -> `bun`
 * 3. `package-lock.json` in `dir` -> `npm`
 * 4. `bun` available on PATH -> `bun`
 * 5. Fallback -> `npm`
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
    const stdout = yield* handle.stdout.pipe(Stream.decodeText(), Stream.mkString);
    const stderr = yield* handle.stderr.pipe(Stream.decodeText(), Stream.mkString);
    const exitCode = yield* handle.exitCode;
    return { exitCode, stdout, stderr };
  }).pipe(
    Effect.scoped,
    Effect.mapError(
      (error) =>
        `Failed to run \`${invocation.command} ${invocation.args.join(' ')}\`: ${String(error)}`,
    ),
  );

const tryResolveManifestPath = (anchorFile: string, packageName: string): string | undefined => {
  if (!hasPackageInNodeModules(dirname(anchorFile), packageName)) {
    return undefined;
  }
  try {
    const req = createRequire(anchorFile);
    return req.resolve(`${packageName}/package.json`);
  } catch {
    return undefined;
  }
};

const readVersionFromManifest = (
  manifestPath: string,
): Effect.Effect<string | undefined, never, FileSystem.FileSystem> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const raw = yield* fs.readFileString(manifestPath);
    const parsed = yield* decodeManifest(raw);
    return parsed.version;
  }).pipe(Effect.orElseSucceed(() => undefined));

export const defaultDomainProbe: DomainProbe = (spec, dir) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const localManifest = tryResolveManifestPath(path.join(dir, 'package.json'), spec.packageName);
    if (localManifest !== undefined) {
      const version = yield* readVersionFromManifest(localManifest);
      return {
        id: spec.id,
        packageName: spec.packageName,
        description: spec.description,
        installed: true,
        version,
        scope: 'local',
        location: path.dirname(localManifest),
      };
    }

    const globalManifest = tryResolveManifestPath(
      path.join(homedir(), '.bun', 'install', 'global', 'package.json'),
      spec.packageName,
    );
    if (globalManifest !== undefined) {
      const version = yield* readVersionFromManifest(globalManifest);
      return {
        id: spec.id,
        packageName: spec.packageName,
        description: spec.description,
        installed: true,
        version,
        scope: 'global',
        location: path.dirname(globalManifest),
      };
    }

    const ambientManifest = tryResolveManifestPath(import.meta.url, spec.packageName);
    if (ambientManifest !== undefined) {
      const version = yield* readVersionFromManifest(ambientManifest);
      return {
        id: spec.id,
        packageName: spec.packageName,
        description: spec.description,
        installed: true,
        version,
        scope: 'workspace',
        location: path.dirname(ambientManifest),
      };
    }

    return {
      id: spec.id,
      packageName: spec.packageName,
      description: spec.description,
      installed: false,
      version: undefined,
      scope: undefined,
      location: undefined,
    };
  });

export const listDomains = (
  dir: string,
  probe: DomainProbe = defaultDomainProbe,
): Effect.Effect<ReadonlyArray<DomainInstallInfo>, never, FileSystem.FileSystem | Path.Path> =>
  Effect.forEach(DOMAINS, (spec) => probe(spec, dir));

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
