import { Console, Effect, Predicate } from 'effect';
import { CliError, Command } from 'effect/cli';
import { type CommandFailure, EXIT, type ExitCode } from './exit.module.js';
import { failure } from './renderers.module.js';

export interface RunOptions {
  /** Printed by `--version`. */
  readonly version: string;
  /** The program name used in `fix:` lines, e.g. `mf skills`. */
  readonly program: string;
}

/** What one run produced. The caller writes it; nothing is printed here. */
export interface CliResult {
  readonly exitCode: ExitCode;
  readonly stdout: string;
  readonly stderr: string;
}

const toText = (args: ReadonlyArray<unknown>): string => `${args.map(String).join(' ')}\n`;

/** A console that collects output instead of printing it. Built per run. */
const capturingConsole = (out: Array<string>, err: Array<string>) =>
  Object.assign(Object.create(globalThis.console), {
    log: (...args: ReadonlyArray<unknown>) => out.push(toText(args)),
    info: (...args: ReadonlyArray<unknown>) => out.push(toText(args)),
    debug: (...args: ReadonlyArray<unknown>) => out.push(toText(args)),
    error: (...args: ReadonlyArray<unknown>) => err.push(toText(args)),
    warn: (...args: ReadonlyArray<unknown>) => err.push(toText(args)),
  });

/**
 * Maps a run that ended in a failure to its exit code and streams. Help text
 * from a usage error is dropped: the error and a `fix:` line replace it.
 * @param error - the failure Effect CLI or the command raised
 * @param program - program name for the `fix:` line
 * @param stdout - what the run printed before it failed
 * @param stderr - what the run wrote to stderr before it failed
 * @returns the exit code and streams for this failure
 */
const outcome = (
  error: CommandFailure | CliError.CliError,
  program: string,
  stdout: string,
  stderr: string,
): CliResult => {
  if (Predicate.isTagged(error, 'CommandFailure')) {
    return {
      exitCode: error.code,
      stdout,
      stderr: `${stderr}${failure(error.message, error.fix, false)}\n`,
    };
  }

  if (error instanceof CliError.ShowHelp && error.errors.length === 0) {
    return { exitCode: EXIT.ok, stdout, stderr };
  }

  const messages =
    error instanceof CliError.ShowHelp ? error.errors.map((item) => item.message) : [error.message];

  return {
    exitCode: EXIT.usage,
    stdout: '',
    stderr: `${failure(messages.join('\n'), `${program} --help`, false)}\n`,
  };
};

/**
 * Runs a command and maps every outcome to one exit code and two streams.
 * - success or `--help`: stdout, exit 0
 * - `CommandFailure`: its message and `fix:` on stderr, its own code
 * - a usage error (unknown flag, bad value): help is dropped, the error and a
 *   `fix:` line go to stderr, exit 2
 * Each call captures its own output, so one command value can run many times.
 * @param command - the root command, built with `defineCommand`
 * @param argv - the arguments after the program name
 * @param options - version and program name
 * @returns the exit code and captured streams
 */
export const runCli = <Name extends string, Input, ContextInput, R>(
  command: Command.Command<Name, Input, ContextInput, CommandFailure, R>,
  argv: ReadonlyArray<string>,
  options: RunOptions,
): Effect.Effect<CliResult, never, R | Command.Environment> =>
  Effect.suspend(() => {
    const out: Array<string> = [];
    const err: Array<string> = [];

    return Command.runWith(command, { version: options.version, renderErrors: false })(argv).pipe(
      Effect.map((): CliResult => ({
        exitCode: EXIT.ok,
        stdout: out.join(''),
        stderr: err.join(''),
      })),
      Effect.catch((error: CommandFailure | CliError.CliError) =>
        Effect.succeed(outcome(error, options.program, out.join(''), err.join(''))),
      ),
      Effect.provideService(Console.Console, capturingConsole(out, err)),
    );
  });

/**
 * Writes a run's captured streams to the process and returns its exit code.
 * @param result - what `runCli` produced
 * @returns the exit code to pass to `process.exit`
 */
export const writeResult = (result: CliResult): ExitCode => {
  if (result.stdout !== '') process.stdout.write(result.stdout);

  if (result.stderr !== '') process.stderr.write(result.stderr);

  return result.exitCode;
};
