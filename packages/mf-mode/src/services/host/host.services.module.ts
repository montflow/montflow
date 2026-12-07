import { Context, Effect, FileSystem, Layer, Option, Path, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import type * as Dispatch from '../../modules/dispatch/index.js';

/**
 * The process the CLI runs in: its environment, which executables are on
 * `PATH`, the spawn `dispatch` makes, and the captured runs `report` (a
 * headless browser) and `workspace` (git) make. Tests provide a fake.
 */

export interface Impl {
  /** The process environment, read once. */
  readonly env: Readonly<Record<string, string | undefined>>;
  /** Whether an executable is on `PATH`. */
  readonly installed: (binary: string) => Effect.Effect<boolean>;
  /** Whether a file at `file` exists and is executable. */
  readonly executable: (file: string) => Effect.Effect<boolean>;
  /**
   * Run a dispatch plan with inherited stdout and stderr in `cwd`.
   * @returns the child's exit code; 127 when the binary cannot be spawned
   */
  readonly run: (plan: Dispatch.Plan, cwd: string) => Effect.Effect<number>;
  /**
   * Run a binary to its end and capture what it printed. Argv only, no shell.
   * @returns the exit code (127 when it cannot be spawned, 124 past the timeout), stdout and stderr
   */
  readonly exec: (
    binary: string,
    args: ReadonlyArray<string>,
    options?: ExecOptions,
  ) => Effect.Effect<Captured>;
}

export interface ExecOptions {
  readonly cwd?: string | undefined;
  readonly stdin?: string | undefined;
  /** Extra environment variables merged over the host process environment. */
  readonly env?: Readonly<Record<string, string | undefined>> | undefined;
  /** Stop the child after this long. Default one minute. */
  readonly timeoutMs?: number | undefined;
}

export interface Captured {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
}

export const Id = '@montflow/ModeHost';

export type Id = typeof Id;

export class Host extends Context.Service<Host, Impl>()(Id) {}

const environment = (): Readonly<Record<string, string | undefined>> =>
  // oxlint-disable-next-line montflow/no-process-env -- the binary's composition root: harness detection reads the environment the CLI runs under.
  process.env;

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);

const decode = (chunks: ReadonlyArray<Uint8Array>): string => {
  const bytes = new Uint8Array(chunks.reduce((total, chunk) => total + chunk.length, 0));
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }

  return new TextDecoder().decode(bytes);
};

const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const env = environment();

  const delimiter = path.sep === '\\' ? ';' : ':';

  // The Effect FileSystem exposes no execute permission check, so this reads the
  // mode bits: any execute bit on a regular file counts.
  const executable = (file: string): Effect.Effect<boolean> =>
    fs.stat(file).pipe(
      Effect.map((info) => info.type === 'File' && (info.mode & 0o111) !== 0),
      Effect.catch(() => Effect.succeed(false)),
    );

  const installed = (binary: string): Effect.Effect<boolean> =>
    Effect.forEach(
      (env['PATH'] ?? '')
        .split(delimiter)
        .filter((dir) => dir.length > 0)
        .map((dir) => path.join(dir, binary)),
      executable,
    ).pipe(Effect.map((found) => found.some(Boolean)));

  return {
    env,
    installed,
    executable,
    run: (plan, cwd) =>
      spawner
        .spawn(
          ChildProcess.make(plan.binary, [...plan.args], {
            cwd,
            env: { ...env, ...plan.env },
            stdin: plan.stdin === undefined ? 'ignore' : Stream.make(encode(plan.stdin)),
            stdout: 'inherit',
            stderr: 'inherit',
          }),
        )
        .pipe(
          Effect.matchEffect({
            onFailure: () => Effect.succeed(127),
            onSuccess: (handle) => handle.exitCode.pipe(Effect.catch(() => Effect.succeed(1))),
          }),
          Effect.scoped,
        ),
    exec: (binary, args, options = {}) =>
      Effect.suspend(() => {
        const out: Array<Uint8Array> = [];
        const err: Array<Uint8Array> = [];

        const captured = (code: number): Captured => ({
          code,
          stdout: decode(out),
          stderr: decode(err),
        });

        return spawner
          .spawn(
            ChildProcess.make(binary, [...args], {
              cwd: options.cwd,
              env: options.env === undefined ? env : { ...env, ...options.env },
              stdin: options.stdin === undefined ? 'ignore' : Stream.make(encode(options.stdin)),
              stdout: 'pipe',
              stderr: 'pipe',
            }),
          )
          .pipe(
            Effect.matchEffect({
              onFailure: (error) =>
                Effect.succeed<Captured>({ code: 127, stdout: '', stderr: error.message }),
              onSuccess: (handle) =>
                Effect.all(
                  [
                    Stream.runForEach(handle.stdout, (chunk) =>
                      Effect.sync(() => {
                        out.push(chunk);
                      }),
                    ).pipe(Effect.ignore({ log: 'Warn', message: 'stream read failed' })),
                    Stream.runForEach(handle.stderr, (chunk) =>
                      Effect.sync(() => {
                        err.push(chunk);
                      }),
                    ).pipe(Effect.ignore({ log: 'Warn', message: 'stream read failed' })),
                    handle.exitCode.pipe(Effect.catch(() => Effect.succeed(1))),
                  ],
                  { concurrency: 'unbounded' },
                ).pipe(Effect.map(([, , code]) => captured(code))),
            }),
            Effect.scoped,
            Effect.timeoutOption(options.timeoutMs ?? 60_000),
            Effect.map(Option.getOrElse(() => captured(124))),
          );
      }),
  } satisfies Impl;
});

/**
 * The host backed by the platform's child process spawner, file system and
 * path services. The entrypoint provides those services.
 */
export const Default = Layer.effect(Host, make);

/**
 * A host with a fixed environment, a fixed set of installed binaries, and a
 * recorder in place of the spawn.
 * @param options - env, installed binaries, and the exit code `run` returns
 */
export const fake = (options: {
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly installed?: ReadonlyArray<string>;
  readonly executables?: ReadonlyArray<string>;
  readonly exitCode?: number;
  readonly runs?: Array<Dispatch.Plan>;
  /** Answers each `exec`; without it every binary is missing (127). */
  readonly exec?: (binary: string, args: ReadonlyArray<string>, options: ExecOptions) => Captured;
}): Layer.Layer<Host> =>
  Layer.succeed(Host, {
    env: options.env ?? {},
    installed: (binary) => Effect.succeed((options.installed ?? []).includes(binary)),
    executable: (file) => Effect.succeed((options.executables ?? []).includes(file)),
    run: (plan) =>
      Effect.sync(() => {
        options.runs?.push(plan);

        return options.exitCode ?? 0;
      }),
    exec: (binary, args, execOptions = {}) =>
      Effect.sync(
        () =>
          options.exec?.(binary, args, execOptions) ?? { code: 127, stdout: '', stderr: 'missing' },
      ),
  });
