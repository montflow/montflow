import { Console, Effect, FileSystem, Path } from 'effect';
import { CliError, Command } from 'effect/cli';
import { Cli as ModeCli } from '@montflow/mode';
import { Cli as ModelFallbackCli } from '@montflow/model-fallback';
import { Cli as PlaybooksCli } from '@montflow/playbooks';
import { Cli as PrinciplesCli } from '@montflow/principles';
import { Cli as ProfilesCli } from '@montflow/profiles';
import { Cli as PromptsCli } from '@montflow/prompts';
import { Cli as ReferencesCli } from '@montflow/references';
import { Cli as SkillsCli } from '@montflow/skills';
import { Cli as WikiCli } from '@montflow/wiki';
import { Cli as WorktreeCli } from '@montflow/worktree';
import { type DomainId } from '../registry/domains.ts';
import { extractInvocations, type Invocation, isPlaceholder } from './extract.ts';

/** The real command tree of every domain, built once per check. */
export const domainCommands = (): Record<DomainId, Command.Command.Any> => ({
  skills: SkillsCli.makeCommand(),
  prompts: PromptsCli.makeCommand(),
  profiles: ProfilesCli.makeCommand(),
  references: ReferencesCli.makeCommand(),
  principles: PrinciplesCli.makeCommand(),
  playbooks: PlaybooksCli.makeCommand(),
  mode: ModeCli.makeCommand(),
  'model-fallback': ModelFallbackCli.makeCommand(),
  worktree: WorktreeCli.makeCommand(),
  wiki: WikiCli.makeCommand(),
});

/** Artifact folders inside each `packages/mf-*` package. Every file in them is read. */
const ARTIFACT_DIRS = ['skills', 'playbooks', 'profiles', 'prompts', 'principles'];

/** Only text files are read; a file without one of these extensions is skipped. */
const TEXT_EXTENSIONS = new Set([
  '.md',
  '.json',
  '.jsonl',
  '.ts',
  '.sh',
  '.tsv',
  '.txt',
  '.yaml',
  '.yml',
]);

const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.turbo', '__snapshots__']);

const isSkippedFile = (name: string): boolean =>
  name === 'CHANGELOG.md' || name.endsWith('.test.ts') || name.endsWith('.generated.ts');

/** One command that does not parse against the real command tree. */
export interface Finding {
  readonly file: string;
  readonly line: number;
  readonly command: string;
  readonly reason: string;
}

/** Usage errors that mean the command is stale: unknown subcommand, unknown flag, bad value. */
const isStale = (error: CliError.CliError): boolean => {
  // A flag written without its value (`--fields` named in prose) is not stale.
  if (error instanceof CliError.InvalidValue) {
    return error.value !== '' && !isPlaceholder(error.value);
  }

  return (
    error instanceof CliError.UnknownSubcommand ||
    error instanceof CliError.UnrecognizedOption ||
    error instanceof CliError.UnexpectedArgument ||
    error instanceof CliError.DuplicateOption
  );
};

const silentConsole = Object.assign(Object.create(globalThis.console), {
  log: () => undefined,
  info: () => undefined,
  debug: () => undefined,
  error: () => undefined,
  warn: () => undefined,
});

/**
 * Parses one argument list against a command tree without running any
 * handler: the root handler is replaced, so a parse that succeeds does nothing.
 * Missing arguments and missing flags are not reported: an artifact may name a
 * command without its values.
 * @param command - the domain's command tree
 * @param args - the arguments after the domain name
 * @returns one message per stale part of the command
 */
export const parseErrors = (command: Command.Command.Any, args: ReadonlyArray<string>) =>
  Command.runWith(
    Command.withHandler(command, () => Effect.void),
    {
      version: '0.0.0',
      renderErrors: false,
    },
  )(args).pipe(
    Effect.as<ReadonlyArray<string>>([]),
    Effect.catch((error) => {
      if (!CliError.isCliError(error)) return Effect.succeed<ReadonlyArray<string>>([]);

      const errors = error instanceof CliError.ShowHelp ? error.errors : [error];

      return Effect.succeed(errors.filter(isStale).map((item) => item.message));
    }),
    Effect.provideService(Console.Console, silentConsole),
  );

/**
 * Checks every invocation in one document.
 * @param file - the path to print in findings
 * @param text - the document
 * @param commands - the domain command trees
 * @returns one finding per stale invocation
 */
export const checkText = (
  file: string,
  text: string,
  commands: Record<DomainId, Command.Command.Any>,
) =>
  Effect.forEach(extractInvocations(text), (invocation: Invocation) =>
    Effect.forEach(invocation.variants, (args) =>
      parseErrors(commands[invocation.domain], args),
    ).pipe(
      Effect.map((perVariant): ReadonlyArray<Finding> => {
        const reasons = [...new Set(perVariant.flat())];

        return reasons.length === 0
          ? []
          : [{ file, line: invocation.line, command: invocation.text, reason: reasons.join('; ') }];
      }),
    ),
  ).pipe(Effect.map((findings) => findings.flat()));

/** Every text file under `dir`, skipping build output, tests, and changelogs. */
const walk = Effect.fn(function* (
  dir: string,
): Effect.fn.Return<ReadonlyArray<string>, never, FileSystem.FileSystem | Path.Path> {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const entries = yield* fs.readDirectory(dir).pipe(Effect.orDie);

  const nested = yield* Effect.forEach(entries.toSorted(), (name) =>
    Effect.gen(function* () {
      const full = path.join(dir, name);
      const info = yield* fs.stat(full).pipe(Effect.orDie);

      if (info.type === 'Directory') return SKIPPED_DIRS.has(name) ? [] : yield* walk(full);

      return [full];
    }),
  );

  return nested.flat();
});

/**
 * The artifact files agents read, under `root`: every text file in each
 * `packages/mf-*` artifact folder, every `CONTEXT.md`, and each package README.
 * Never `.agents/` (generated copies), changelogs, tests, snapshots, or
 * generated code.
 * @param root - the repository root
 * @returns absolute file paths, sorted
 */
export const artifactFiles = Effect.fn(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const packagesDir = path.join(root, 'packages');

  const packages = (yield* fs.readDirectory(packagesDir))
    .filter((name) => name.startsWith('mf-'))
    .map((name) => path.join(packagesDir, name));

  const files = yield* Effect.forEach(packages, (pkg) =>
    Effect.gen(function* () {
      const all = yield* walk(pkg);

      const artifactRoots = ARTIFACT_DIRS.map((name) => `${path.join(pkg, name)}${path.sep}`);

      return all.filter((file) => {
        const name = path.basename(file);

        if (isSkippedFile(name)) return false;

        if (name === 'CONTEXT.md' || file === path.join(pkg, 'README.md')) return true;

        return (
          artifactRoots.some((prefix) => file.startsWith(prefix)) &&
          TEXT_EXTENSIONS.has(path.extname(name))
        );
      });
    }),
  );

  return files.flat().toSorted();
});

/**
 * Checks every artifact under `root`.
 * @param root - the repository root
 * @returns the scanned file count and every finding, paths relative to `root`
 */
export const checkArtifacts = Effect.fn(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const commands = domainCommands();
  const files = yield* artifactFiles(root);

  const findings = yield* Effect.forEach(files, (file) =>
    fs
      .readFileString(file)
      .pipe(Effect.flatMap((text) => checkText(path.relative(root, file), text, commands))),
  );

  return { files: files.length, findings: findings.flat() };
});
