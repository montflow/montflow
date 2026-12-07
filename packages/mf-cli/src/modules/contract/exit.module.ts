import { Data } from 'effect';

/** Exit codes. Every command ends with one of these, never another number. */
export const EXIT = {
  /** The command ran and everything it checked passed. */
  ok: 0,
  /** A check failed or the store drifted. The output says which. */
  checkFailed: 1,
  /** The command line was wrong: unknown flag, bad value, conflicting modes. */
  usage: 2,
} as const;

export type ExitCode = (typeof EXIT)[keyof typeof EXIT];

/**
 * A command's expected failure. `message` says what happened, `fix` is the
 * exact next command. Rendered to stderr; the process exits with `code`.
 */
export class CommandFailure extends Data.TaggedError('CommandFailure')<{
  readonly code: typeof EXIT.checkFailed | typeof EXIT.usage;
  readonly message: string;
  readonly fix: string;
}> {}

/**
 * A usage error (exit 2).
 * @param message - what was wrong with the command line
 * @param fix - the corrected command, exact
 * @returns a failure to yield or fail with
 */
export const usage = (message: string, fix: string): CommandFailure =>
  new CommandFailure({ code: EXIT.usage, message, fix });

/**
 * A failed check or drift (exit 1).
 * @param message - what failed
 * @param fix - the command that repairs it, exact
 * @returns a failure to yield or fail with
 */
export const checkFailed = (message: string, fix: string): CommandFailure =>
  new CommandFailure({ code: EXIT.checkFailed, message, fix });
