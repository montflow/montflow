import { NodeServices } from '@effect/platform-node';
import { Effect, FileSystem, Path, Schema } from 'effect';
import { Command } from 'effect/cli';
import { expect } from 'vitest';
import { type CommandFailure, runCli } from '../modules/contract/index.js';

/** The flags that select each output mode. The agent default adds none. */
export const MODE_FLAGS = {
  agent: [],
  verbose: ['--verbose'],
  json: ['--json'],
  human: ['--human'],
  count: ['--count'],
} as const satisfies Readonly<Record<string, ReadonlyArray<string>>>;

export type Mode = keyof typeof MODE_FLAGS;

export const MODES: ReadonlyArray<Mode> = Object.keys(MODE_FLAGS).filter(
  (key): key is Mode => key in MODE_FLAGS,
);

/** One command, run in each mode, compared against one stored snapshot file. */
export interface ConformanceCase {
  readonly command: Command.Command.Any;
  /** Arguments common to every mode, e.g. `['--dir', fixtureDir]`. */
  readonly args: ReadonlyArray<string>;
  /** The snapshot file, committed next to the test. */
  readonly snapshot: string;
  /** Modes to run; defaults to every mode. */
  readonly modes?: ReadonlyArray<Mode>;
  /** Program name for `fix:` lines. Defaults to `mf`. */
  readonly program?: string;
}

// oxlint-disable-next-line montflow/no-process-env -- the snapshot update switch is set by whoever runs the test suite; it is this harness's only input.
const UPDATING = process.env['MF_CONFORMANCE_UPDATE'] === '1';

/** Runs one file-system effect under the platform services, so the harness never imports node:fs. */
const files = <A, E>(
  use: (fs: FileSystem.FileSystem, path: Path.Path) => Effect.Effect<A, E>,
): Promise<A> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    return yield* use(fs, path);
  }).pipe(Effect.provide(NodeServices.layer), Effect.orDie, Effect.runPromise);

/**
 * Runs the case in each mode and compares every result to the snapshot.
 * Agent, verbose, json and count output must carry no color or icons.
 * A missing snapshot fails; write it once with `MF_CONFORMANCE_UPDATE=1`.
 * @param conformance - the command, arguments, snapshot path and modes
 * @returns a promise that resolves when every mode matches
 */
export const conform = async (conformance: ConformanceCase): Promise<void> => {
  const program = conformance.program ?? 'mf';

  const entries = await Promise.all(
    (conformance.modes ?? MODES).map(async (mode) => {
      const argv = [...conformance.args, ...MODE_FLAGS[mode]];

      // SAFETY: every montflow command is built with defineCommand, so its error channel is CommandFailure and its requirements resolve to NodeServices.
      const runnable = conformance.command as Command.Command<
        string,
        unknown,
        unknown,
        CommandFailure,
        NodeServices.NodeServices
      >;

      const result = await runCli(runnable, argv, { version: '0.0.0', program }).pipe(
        Effect.provide(NodeServices.layer),
        Effect.runPromise,
      );

      return [mode, { args: argv, ...result }] as const;
    }),
  );

  for (const [mode, snapshot] of entries) {
    if (mode === 'human') continue;
    expect(
      ['\u001b', '✓', '✗', '⚠', '●'].some((mark) =>
        `${snapshot.stdout}${snapshot.stderr}`.includes(mark),
      ),
      `${mode} output must carry no color or icons`,
    ).toBe(false);
  }

  const text = `${Schema.encodeSync(Schema.fromJsonString(Schema.Json, { space: 2 }))(Object.fromEntries(entries))}\n`;

  if (UPDATING) {
    await files((fs, path) =>
      fs
        .makeDirectory(path.dirname(conformance.snapshot), { recursive: true })
        .pipe(Effect.andThen(fs.writeFileString(conformance.snapshot, text))),
    );

    return;
  }

  if (!(await files((fs) => fs.exists(conformance.snapshot)))) {
    throw new Error(
      `no conformance snapshot at ${conformance.snapshot}\nfix: MF_CONFORMANCE_UPDATE=1 rerun the test, then commit the file`,
    );
  }

  expect(
    Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json))(
      await files((fs) => fs.readFileString(conformance.snapshot)),
    ),
  ).toEqual(Object.fromEntries(entries));
};
