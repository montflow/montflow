import { Config, Effect, Option } from 'effect';
import { Command } from 'effect/cli';
import { checkFailed, defineCommand, defineOutput, respond, usage, type Row } from '@montflow/cli';
import { optionalBoolean, optionalString } from '@montflow/version/cli';
import * as Engines from './engines.apps.module.js';

const INVOCATION = 'mf worktree';

const dirFlag = optionalString('dir', 'Repository root. Defaults to the working directory.');

const rootOf = (dir: Option.Option<string>): string => Option.getOrUndefined(dir) ?? process.cwd();

const SNATCH_OUTPUT = defineOutput({
  step: { type: 'string', description: 'skip, copy, or setup.' },
  target: { type: 'string', description: 'The file, command, or worktree the step acted on.' },
  outcome: {
    type: 'string',
    description: 'copied, kept, absent, skipped, ran, or trusted.',
  },
  detail: { type: 'string', description: 'Why the step ended this way.' },
});

const CHECK_OUTPUT = defineOutput({
  check: { type: 'string', description: 'postinstall or worktree.json.' },
  status: { type: 'string', description: 'ok, missing, invalid, or fixed.' },
  target: { type: 'string', description: 'The file the check reads or repairs.' },
  detail: { type: 'string', description: 'What is wrong, or what to add.' },
});

/** The parent command prints only its usage, so its output has no fields. */
const RAW_OUTPUT = defineOutput({});

const snatchRow = (row: Engines.SnatchRow): Row<typeof SNATCH_OUTPUT> => ({
  step: row.step,
  target: row.target,
  outcome: row.outcome,
  detail: row.detail,
});

const checkRow = (row: Engines.CheckRow): Row<typeof CHECK_OUTPUT> => ({
  check: row.check,
  status: row.status,
  target: row.target,
  detail: row.detail,
});

/** Fail the command when any finding is missing or invalid, with the repair as the fix line. */
const failOnDrift = (rows: ReadonlyArray<Engines.CheckRow>) => {
  const drift = Engines.failing(rows);

  if (drift.length === 0) return Effect.void;

  const fix = drift.some((row) => row.status === 'invalid')
    ? `edit ${drift.find((row) => row.status === 'invalid')?.target ?? 'the worktree config'}`
    : `${INVOCATION} doctor`;

  return Effect.fail(
    checkFailed(`${drift.length} worktree ${drift.length === 1 ? 'check' : 'checks'} failed`, fix),
  );
};

export const makeCommand = () => {
  const snatchCommand = defineCommand(
    'snatch',
    {
      description:
        'Hydrate this worktree from the main one: copy git-ignored local config (the built-in mode roles and workspace files plus any declared in .agents/@montflow/worktree.json), run direnv allow and the declared setup steps, and mark the worktree trusted for Claude Code. Does nothing in the main worktree.',
      output: SNATCH_OUTPUT,
      config: { dir: dirFlag },
    },
    (input) =>
      Effect.gen(function* () {
        const home = yield* Config.String('HOME').pipe(Effect.orElseSucceed(() => undefined));
        const guard = yield* Config.String(Engines.GUARD_ENV).pipe(Effect.orElseSucceed(() => ''));

        const rows = yield* Engines.snatch({
          cwd: rootOf(input.dir),
          home,
          nested: guard === '1',
        }).pipe(Effect.mapError((error) => checkFailed(error.message, error.fix)));

        yield* respond(SNATCH_OUTPUT, rows.map(snatchRow), input.output);
      }),
  );

  const verifyCommand = defineCommand(
    'verify',
    {
      description:
        'Check that the root postinstall runs mf worktree snatch and that the committed worktree.json is valid. Read-only. Non-zero on any missing or invalid check.',
      output: CHECK_OUTPUT,
      config: { dir: dirFlag },
    },
    (input) =>
      Engines.verify(rootOf(input.dir)).pipe(
        Effect.mapError((error) => checkFailed(error.message, error.fix)),
        Effect.flatMap((rows) =>
          respond(CHECK_OUTPUT, rows.map(checkRow), input.output).pipe(
            Effect.andThen(failOnDrift(rows)),
          ),
        ),
      ),
  );

  const doctorCommand = defineCommand(
    'doctor',
    {
      description:
        'Repair the root postinstall so it runs mf worktree snatch, keeping every other script. With --check, report drift without writing.',
      output: CHECK_OUTPUT,
      config: {
        check: optionalBoolean('check', 'Report drift without writing anything.'),
        dir: dirFlag,
      },
    },
    (input) =>
      Engines.doctor(rootOf(input.dir), input.check).pipe(
        Effect.mapError((error) => checkFailed(error.message, error.fix)),
        Effect.flatMap((rows) =>
          respond(CHECK_OUTPUT, rows.map(checkRow), input.output).pipe(
            Effect.andThen(failOnDrift(rows)),
          ),
        ),
      ),
  );

  return defineCommand(
    'worktree',
    {
      description:
        'Hydrate git worktrees: copy git-ignored local config from the main worktree and bootstrap the environment, wired through the root postinstall.',
      output: RAW_OUTPUT,
      config: {},
    },
    () =>
      Effect.fail(
        usage(`usage: ${INVOCATION} snatch | verify | doctor [--check]`, `${INVOCATION} --help`),
      ),
  ).pipe(Command.withSubcommands([snatchCommand, verifyCommand, doctorCommand]));
};
