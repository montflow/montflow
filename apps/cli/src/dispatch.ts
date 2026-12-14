import type { NodeServices } from '@effect/platform-node/NodeServices';
import { Console, Effect, Match, Path, Predicate, Stdio } from 'effect';
import { CliError, Command } from 'effect/cli';
import { type CommandFailure, resolveRepoRoot, runCli, writeResult } from './modules/index.js';
import {
  type ConfigFileError,
  type LegacyConfigError,
  checkLegacy,
  readConfig,
  readLock,
  undeclaredWarnings,
} from './config/index.js';
import { type BuildInfo } from '@montflow/version';
import * as VersionCli from '@montflow/version/cli';
import type * as ModePkg from '@montflow/mode';
import type * as PlaybooksPkg from '@montflow/playbooks';
import type * as PrinciplesPkg from '@montflow/principles';
import type * as ProfilesPkg from '@montflow/profiles';
import type * as PromptsPkg from '@montflow/prompts';
import type * as ReferencesPkg from '@montflow/references';
import type * as SkillsPkg from '@montflow/skills';
import type * as TraitsPkg from '@montflow/traits';
import type * as WikiPkg from '@montflow/wiki';
import type * as WorktreePkg from '@montflow/worktree';
import manifest from '../package.json' with { type: 'json' };
import {
  type DomainLoadError,
  type MissingDomainPackageError,
  resolveDomainPackage,
  resolvePackageManifest,
} from './loader/lazy-load.ts';
import { setupCommand } from './setup/command.ts';
import { packagesCommand } from './packages/command.ts';
import { updateCommand } from './update/command.ts';
import { DOMAINS, type DomainId } from './registry/domains.ts';

export const PACKAGE_ROOT = `${import.meta.dirname}/..`;

export const PACKAGE_IDENTITY = {
  name: manifest.name,
  version: manifest.version,
} satisfies BuildInfo.GeneratedIdentity;

interface DomainPackage {
  readonly Cli: { readonly makeCommand: () => Command.Command.Any };
}

export interface DispatchOptions {
  readonly cwd?: string | undefined;
  readonly importer?: ((specifier: string) => Promise<DomainPackage>) | undefined;
}

const isDomainId = (value: string): value is DomainId => DOMAINS.some((spec) => spec.id === value);

const exitFailed = Effect.sync(() => {
  process.exitCode = 1;
});

/** The `--dir` value, the repository every domain command and setup act on. */
const dirFlag = (args: ReadonlyArray<string>): string | undefined => {
  const at = args.findIndex((arg) => arg === '--dir' || arg.startsWith('--dir='));
  const flag = args[at];

  if (flag === undefined) return undefined;

  return flag === '--dir' ? args[at + 1] : flag.slice('--dir='.length);
};

/**
 * Runs before setup or a domain command: refuses a repo still on montflow 0.x
 * config, and on `doctor` and `verify` warns about each package the config or
 * lock names that the repo does not have installed. Reads no domain package.
 * `root` is the git root above `--dir` or the working directory.
 */
const preflight = (
  args: ReadonlyArray<string>,
  root: string,
): Effect.Effect<void, LegacyConfigError | ConfigFileError, NodeServices> =>
  Effect.gen(function* () {
    yield* checkLegacy(root);

    if (args[1] !== 'doctor' && args[1] !== 'verify') return;

    const path = yield* Path.Path;
    const anchor = path.join(root, 'package.json');
    const config = yield* readConfig(root);
    const lock = yield* readLock(root);

    const installed = yield* Effect.filter(DOMAINS, (spec) =>
      resolvePackageManifest(anchor, spec.packageName).pipe(Effect.map(Predicate.isNotUndefined)),
    );

    const warnings = undeclaredWarnings(
      config,
      lock,
      new Set(installed.map((spec) => spec.packageName)),
    );

    for (const warning of warnings) yield* Console.error(warning);
  });

export const formatHelp = (): string => {
  const lines = [
    `mf (${PACKAGE_IDENTITY.name} ${PACKAGE_IDENTITY.version})`,
    '',
    'Usage:',
    '  mf <command> [args...]',
    '  mf --help | -h',
    '  mf --version | -v',
    '',
    'Core commands:',
    `  ${'setup'.padEnd(16)}Install and verify Montflow in a Git repository.`,
    `  ${'packages'.padEnd(16)}Inspect, install, and remove optional Montflow domain packages.`,
    `  ${'update'.padEnd(16)}Move every installed @montflow/* package to one version and run doctor.`,
    `  ${'version'.padEnd(16)}Print this CLI build identity and the installed store version.`,
    '',
    'Domain commands (lazy-loaded on demand):',
    ...DOMAINS.map((spec) => `  ${spec.id.padEnd(16)}${spec.description}`),
    '',
    'Global flags:',
    '  --no-update-check   Skip the background update check.',
  ];

  return lines.join('\n');
};

/**
 * Runs a domain command through the shared output contract: `runCli` captures
 * its output, and `writeResult` prints it with the exit code and `fix:` lines.
 * @param command - the domain's command tree, built with `defineCommand`
 * @param args - the arguments after the domain name
 * @param domain - the domain id, used as the `fix:` program name
 * @returns an effect that prints the result and sets the exit code
 */
const runDomainCli = (
  command: Command.Command.Any,
  args: ReadonlyArray<string>,
  domain: DomainId,
): Effect.Effect<void, never, NodeServices> =>
  Effect.gen(function* () {
    // SAFETY: every domain command is built with defineCommand, so its error channel is CommandFailure and its requirements resolve to NodeServices.
    const runnable = command as Command.Command<
      string,
      unknown,
      unknown,
      CommandFailure,
      NodeServices
    >;

    const result = yield* runCli(runnable, args, {
      version: PACKAGE_IDENTITY.version,
      program: `mf ${domain}`,
    });

    const code = writeResult(result);

    if (code !== 0) process.exitCode = code;
  });

const runCommandWithArgs = <Name extends string, Input, ContextInput, E, R>(
  command: Command.Command<Name, Input, ContextInput, E, R>,
  args: ReadonlyArray<string>,
): Effect.Effect<void, E | CliError.CliError, NodeServices> =>
  Effect.gen(function* () {
    // SAFETY: every domain CLI command's layers resolve to NodeServices.
    const runnable = command as Command.Command<Name, Input, ContextInput, E, NodeServices>;
    const stdio = yield* Stdio.Stdio;
    yield* Command.run(runnable, { version: PACKAGE_IDENTITY.version }).pipe(
      Effect.provideService(Stdio.Stdio, { ...stdio, args: Effect.succeed(args) }),
    );
  });

const versionRootCommand = Command.make('mf').pipe(
  Command.withDescription('Unified Montflow CLI.'),
  Command.withSubcommands([
    VersionCli.versionCommand({ packageRoot: PACKAGE_ROOT, generated: PACKAGE_IDENTITY }),
  ]),
);

/** The core commands as one `mf` tree, for the generated `apps/cli/CLI.md`. */
export const coreCommand = () =>
  Command.make('mf').pipe(
    Command.withDescription(
      'Core commands of the unified Montflow CLI. Each domain command has its own reference in `packages/mf-<domain>/CLI.md`.',
    ),
    Command.withSubcommands([
      setupCommand(PACKAGE_IDENTITY.version),
      packagesCommand,
      updateCommand(),
      VersionCli.versionCommand({ packageRoot: PACKAGE_ROOT, generated: PACKAGE_IDENTITY }),
    ]),
  );

const narrowImporter = <P>(
  importer: ((specifier: string) => Promise<DomainPackage>) | undefined,
): ((specifier: string) => Promise<P>) | undefined => {
  if (importer === undefined) return undefined;

  // SAFETY: caller's test importer resolves the requested @montflow/<domain> specifier to its module namespace.
  return importer as (specifier: string) => Promise<P>;
};

const runDomainCommand = (
  domain: DomainId,
  args: ReadonlyArray<string>,
  cwd: string,
  importer?: (specifier: string) => Promise<DomainPackage>,
): Effect.Effect<
  void,
  MissingDomainPackageError | DomainLoadError | CliError.CliError | VersionCli.BuildInfoError,
  NodeServices
> =>
  Match.value(domain).pipe(
    Match.when('skills', () =>
      resolveDomainPackage<typeof SkillsPkg>('@montflow/skills', cwd, {
        importer: narrowImporter<typeof SkillsPkg>(importer),
      }).pipe(Effect.flatMap((pkg) => runDomainCli(pkg.Cli.makeCommand(), args, domain))),
    ),
    Match.when('prompts', () =>
      resolveDomainPackage<typeof PromptsPkg>('@montflow/prompts', cwd, {
        importer: narrowImporter<typeof PromptsPkg>(importer),
      }).pipe(Effect.flatMap((pkg) => runDomainCli(pkg.Cli.makeCommand(), args, domain))),
    ),
    Match.when('profiles', () =>
      resolveDomainPackage<typeof ProfilesPkg>('@montflow/profiles', cwd, {
        importer: narrowImporter<typeof ProfilesPkg>(importer),
      }).pipe(Effect.flatMap((pkg) => runDomainCli(pkg.Cli.makeCommand(), args, domain))),
    ),
    Match.when('references', () =>
      resolveDomainPackage<typeof ReferencesPkg>('@montflow/references', cwd, {
        importer: narrowImporter<typeof ReferencesPkg>(importer),
      }).pipe(Effect.flatMap((pkg) => runDomainCli(pkg.Cli.makeCommand(), args, domain))),
    ),
    Match.when('principles', () =>
      resolveDomainPackage<typeof PrinciplesPkg>('@montflow/principles', cwd, {
        importer: narrowImporter<typeof PrinciplesPkg>(importer),
      }).pipe(Effect.flatMap((pkg) => runDomainCli(pkg.Cli.makeCommand(), args, domain))),
    ),
    Match.when('playbooks', () =>
      resolveDomainPackage<typeof PlaybooksPkg>('@montflow/playbooks', cwd, {
        importer: narrowImporter<typeof PlaybooksPkg>(importer),
      }).pipe(Effect.flatMap((pkg) => runDomainCli(pkg.Cli.makeCommand(), args, domain))),
    ),
    Match.when('mode', () =>
      resolveDomainPackage<typeof ModePkg>('@montflow/mode', cwd, {
        importer: narrowImporter<typeof ModePkg>(importer),
      }).pipe(Effect.flatMap((pkg) => runDomainCli(pkg.Cli.makeCommand(), args, domain))),
    ),
    Match.when('worktree', () =>
      resolveDomainPackage<typeof WorktreePkg>('@montflow/worktree', cwd, {
        importer: narrowImporter<typeof WorktreePkg>(importer),
      }).pipe(Effect.flatMap((pkg) => runDomainCli(pkg.Cli.makeCommand(), args, domain))),
    ),
    Match.when('wiki', () =>
      resolveDomainPackage<typeof WikiPkg>('@montflow/wiki', cwd, {
        importer: narrowImporter<typeof WikiPkg>(importer),
      }).pipe(Effect.flatMap((pkg) => runDomainCli(pkg.Cli.makeCommand(), args, domain))),
    ),
    Match.when('traits', () =>
      resolveDomainPackage<typeof TraitsPkg>('@montflow/traits', cwd, {
        importer: narrowImporter<typeof TraitsPkg>(importer),
      }).pipe(Effect.flatMap((pkg) => runDomainCli(pkg.Cli.makeCommand(), args, domain))),
    ),
    Match.exhaustive,
  );

export const dispatch = (
  rawArgs: ReadonlyArray<string>,
  options?: DispatchOptions,
): Effect.Effect<void, CliError.CliError, NodeServices> =>
  Effect.gen(function* () {
    const args = rawArgs.filter((arg) => arg !== '--no-update-check');
    const first = args[0];

    if (first === undefined || first === '--help' || first === '-h' || first === 'help') {
      yield* Console.log(formatHelp());

      return;
    }

    yield* VersionCli.announce({
      packageRoot: PACKAGE_ROOT,
      identity: PACKAGE_IDENTITY,
      args: rawArgs,
    });

    if (first === '--version' || first === '-v' || first === 'version') {
      const normalized = first === '-v' ? ['--version', ...args.slice(1)] : args;
      yield* runCommandWithArgs(versionRootCommand, normalized).pipe(
        Effect.catchTag('BuildInfo.Error', (err) =>
          Console.error(err.message).pipe(Effect.andThen(exitFailed)),
        ),
      );

      return;
    }

    const cwd = options?.cwd ?? process.cwd();

    if (first === 'setup' || isDomainId(first)) {
      const path = yield* Path.Path;

      const refuse = (err: LegacyConfigError | ConfigFileError) =>
        Console.error(err.message).pipe(Effect.andThen(exitFailed), Effect.as(false));

      const root = yield* resolveRepoRoot(path.resolve(cwd, dirFlag(args) ?? '.'));

      const proceed = yield* preflight(args, root).pipe(
        Effect.as(true),
        Effect.catchTags({ LegacyConfigError: refuse, ConfigFileError: refuse }),
      );

      if (!proceed) return;
    }

    if (first === 'setup') {
      const result = yield* runCli(
        setupCommand(PACKAGE_IDENTITY.version, options?.cwd),
        args.slice(1),
        {
          version: PACKAGE_IDENTITY.version,
          program: 'mf setup',
        },
      );

      const code = writeResult(result);

      if (code !== 0) process.exitCode = code;

      return;
    }

    if (first === 'packages') {
      yield* runCommandWithArgs(packagesCommand, args.slice(1));

      return;
    }

    if (first === 'update') {
      const result = yield* runCli(updateCommand({ cwd: options?.cwd }), args.slice(1), {
        version: PACKAGE_IDENTITY.version,
        program: 'mf update',
      });

      const code = writeResult(result);

      if (code !== 0) process.exitCode = code;

      return;
    }

    if (isDomainId(first)) {
      yield* runDomainCommand(first, args.slice(1), cwd, options?.importer).pipe(
        Effect.catchTags({
          MissingDomainPackageError: (err) =>
            Console.error(err.message).pipe(Effect.andThen(exitFailed)),
          DomainLoadError: (err) => Console.error(err.message).pipe(Effect.andThen(exitFailed)),
          'BuildInfo.Error': (err) => Console.error(err.message).pipe(Effect.andThen(exitFailed)),
        }),
      );

      return;
    }

    const validCommands = [
      'packages',
      'setup',
      'update',
      'version',
      ...DOMAINS.map((spec) => spec.id),
    ].join(', ');

    yield* Console.error(
      `Unknown command '${first}'.\nValid commands: ${validCommands}\nRun \`mf --help\` for usage.`,
    );
    yield* exitFailed;
  });
