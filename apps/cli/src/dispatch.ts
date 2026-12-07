import type { NodeServices } from '@effect/platform-node';
import { Console, Effect, Match, Stdio } from 'effect';
import { CliError, Command } from 'effect/cli';
import { type BuildInfo } from '@montflow/version';
import * as VersionCli from '@montflow/version/cli';
import type * as ModePkg from '@montflow/mode';
import type * as ModelFallbackPkg from '@montflow/model-fallback';
import type * as PlaybooksPkg from '@montflow/playbooks';
import type * as PrinciplesPkg from '@montflow/principles';
import type * as ProfilesPkg from '@montflow/profiles';
import type * as PromptsPkg from '@montflow/prompts';
import type * as ReferencesPkg from '@montflow/references';
import type * as ReviewsPkg from '@montflow/reviews';
import type * as SkillsPkg from '@montflow/skills';
import manifest from '../package.json' with { type: 'json' };
import * as ModeCommand from './commands/mode.ts';
import * as ModelFallbackCommand from './commands/model-fallback.ts';
import * as PlaybooksCommand from './commands/playbooks.ts';
import * as PrinciplesCommand from './commands/principles.ts';
import * as ProfilesCommand from './commands/profiles.ts';
import * as PromptsCommand from './commands/prompts.ts';
import * as ReferencesCommand from './commands/references.ts';
import * as ReviewsCommand from './commands/reviews.ts';
import * as SkillsCommand from './commands/skills.ts';
import {
  type DomainLoadError,
  type MissingDomainPackageError,
  resolveDomainPackage,
} from './loader/lazy-load.ts';
import { packagesCommand } from './packages/command.ts';
import { DOMAINS, type DomainId } from './registry/domains.ts';

export const PACKAGE_ROOT = `${import.meta.dirname}/..`;

export const PACKAGE_IDENTITY = {
  name: manifest.name,
  version: manifest.version,
} satisfies BuildInfo.GeneratedIdentity;

export type AnyDomainPackage =
  | typeof SkillsPkg
  | typeof PromptsPkg
  | typeof ProfilesPkg
  | typeof ReviewsPkg
  | typeof ReferencesPkg
  | typeof PrinciplesPkg
  | typeof PlaybooksPkg
  | typeof ModePkg
  | typeof ModelFallbackPkg;

export interface DispatchOptions {
  readonly cwd?: string | undefined;
  readonly importer?: ((specifier: string) => Promise<AnyDomainPackage>) | undefined;
}

const isDomainId = (value: string): value is DomainId => DOMAINS.some((spec) => spec.id === value);

const exitFailed = Effect.sync(() => {
  process.exitCode = 1;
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
    `  ${'packages'.padEnd(16)}Inspect, install, and remove optional Montflow domain packages.`,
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

const runCommandWithArgs = <Name extends string, Input, ContextInput, E, R>(
  command: Command.Command<Name, Input, ContextInput, E, R>,
  args: ReadonlyArray<string>,
): Effect.Effect<void, E | CliError.CliError, NodeServices.NodeServices> =>
  Effect.gen(function* () {
    // SAFETY: every domain CLI command's layers resolve to NodeServices.
    const runnable = command as Command.Command<
      Name,
      Input,
      ContextInput,
      E,
      NodeServices.NodeServices
    >;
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

const narrowImporter = <P>(
  importer: ((specifier: string) => Promise<AnyDomainPackage>) | undefined,
): ((specifier: string) => Promise<P>) | undefined => {
  if (importer === undefined) return undefined;
  // SAFETY: caller's test importer resolves the requested @montflow/<domain> specifier to its module namespace.
  return importer as (specifier: string) => Promise<P>;
};

const runDomainCommand = (
  domain: DomainId,
  args: ReadonlyArray<string>,
  cwd: string,
  importer?: (specifier: string) => Promise<AnyDomainPackage>,
): Effect.Effect<
  void,
  MissingDomainPackageError | DomainLoadError | CliError.CliError | VersionCli.BuildInfoError,
  NodeServices.NodeServices
> =>
  Match.value(domain).pipe(
    Match.when('skills', () =>
      resolveDomainPackage<typeof SkillsPkg>('@montflow/skills', cwd, {
        importer: narrowImporter<typeof SkillsPkg>(importer),
      }).pipe(Effect.flatMap((pkg) => runCommandWithArgs(SkillsCommand.makeCommand(pkg), args))),
    ),
    Match.when('prompts', () =>
      resolveDomainPackage<typeof PromptsPkg>('@montflow/prompts', cwd, {
        importer: narrowImporter<typeof PromptsPkg>(importer),
      }).pipe(Effect.flatMap((pkg) => runCommandWithArgs(PromptsCommand.makeCommand(pkg), args))),
    ),
    Match.when('profiles', () =>
      resolveDomainPackage<typeof ProfilesPkg>('@montflow/profiles', cwd, {
        importer: narrowImporter<typeof ProfilesPkg>(importer),
      }).pipe(Effect.flatMap((pkg) => runCommandWithArgs(ProfilesCommand.makeCommand(pkg), args))),
    ),
    Match.when('reviews', () =>
      resolveDomainPackage<typeof ReviewsPkg>('@montflow/reviews', cwd, {
        importer: narrowImporter<typeof ReviewsPkg>(importer),
      }).pipe(Effect.flatMap((pkg) => runCommandWithArgs(ReviewsCommand.makeCommand(pkg), args))),
    ),
    Match.when('references', () =>
      resolveDomainPackage<typeof ReferencesPkg>('@montflow/references', cwd, {
        importer: narrowImporter<typeof ReferencesPkg>(importer),
      }).pipe(
        Effect.flatMap((pkg) => runCommandWithArgs(ReferencesCommand.makeCommand(pkg), args)),
      ),
    ),
    Match.when('principles', () =>
      resolveDomainPackage<typeof PrinciplesPkg>('@montflow/principles', cwd, {
        importer: narrowImporter<typeof PrinciplesPkg>(importer),
      }).pipe(
        Effect.flatMap((pkg) => runCommandWithArgs(PrinciplesCommand.makeCommand(pkg), args)),
      ),
    ),
    Match.when('playbooks', () =>
      resolveDomainPackage<typeof PlaybooksPkg>('@montflow/playbooks', cwd, {
        importer: narrowImporter<typeof PlaybooksPkg>(importer),
      }).pipe(Effect.flatMap((pkg) => runCommandWithArgs(PlaybooksCommand.makeCommand(pkg), args))),
    ),
    Match.when('mode', () =>
      resolveDomainPackage<typeof ModePkg>('@montflow/mode', cwd, {
        importer: narrowImporter<typeof ModePkg>(importer),
      }).pipe(Effect.flatMap((pkg) => runCommandWithArgs(ModeCommand.makeCommand(pkg), args))),
    ),
    Match.when('model-fallback', () =>
      resolveDomainPackage<typeof ModelFallbackPkg>('@montflow/model-fallback', cwd, {
        importer: narrowImporter<typeof ModelFallbackPkg>(importer),
      }).pipe(
        Effect.flatMap((pkg) => runCommandWithArgs(ModelFallbackCommand.makeCommand(pkg), args)),
      ),
    ),
    Match.exhaustive,
  );

export const dispatch = (
  rawArgs: ReadonlyArray<string>,
  options?: DispatchOptions,
): Effect.Effect<void, CliError.CliError, NodeServices.NodeServices> =>
  Effect.gen(function* () {
    const args = rawArgs.filter((arg) => arg !== '--no-update-check');
    const first = args[0];

    if (first === undefined || first === '--help' || first === '-h' || first === 'help') {
      yield* Console.log(formatHelp());
      return;
    }

    if (first === '--version' || first === '-v' || first === 'version') {
      const normalized = first === '-v' ? ['--version', ...args.slice(1)] : args;
      const stdio = yield* Stdio.Stdio;
      yield* VersionCli.execute({
        command: versionRootCommand,
        identity: PACKAGE_IDENTITY,
        packageRoot: PACKAGE_ROOT,
      }).pipe(
        Effect.provideService(Stdio.Stdio, { ...stdio, args: Effect.succeed(normalized) }),
        Effect.catchTag('BuildInfo.Error', (err) =>
          Console.error(err.message).pipe(Effect.andThen(exitFailed)),
        ),
      );
      return;
    }

    if (first === 'packages') {
      yield* runCommandWithArgs(packagesCommand, args.slice(1));
      return;
    }

    if (isDomainId(first)) {
      const cwd = options?.cwd ?? process.cwd();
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

    const validCommands = ['packages', 'version', ...DOMAINS.map((spec) => spec.id)].join(', ');
    yield* Console.error(
      `Unknown command '${first}'.\nValid commands: ${validCommands}\nRun \`mf --help\` for usage.`,
    );
    yield* exitFailed;
  });
