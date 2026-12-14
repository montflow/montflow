import { Effect, FileSystem, Option, Path, Result } from 'effect';
import { optionalBoolean, optionalString } from '@montflow/version/cli';
import { checkFailed, defineCommand, defineOutput, respond, usage } from '../modules/index.ts';
import { detectPackageManager, parsePackageManager } from '../packages/engines.ts';
import { choices, parseChoices } from './options.ts';
import {
  checkRule,
  discover,
  planSetup,
  repoRoot,
  stepRow,
  type SetupRow,
  type Step,
} from './plan.ts';
import { runStep } from './apply.ts';
import { wizard } from './wizard.ts';

const output = defineOutput({
  phase: { type: 'string', description: 'Discovery, application, or verification phase.' },
  target: { type: 'string', description: 'Domain, file, or repository setting.' },
  status: { type: 'string', description: 'Detected state or step outcome.' },
  detail: { type: 'string', description: 'Planned operation or failure details.' },
});

const fix = 'mf setup --help';

const opt = Option.getOrUndefined;

export const setupCommand = (version: string, cwd = process.cwd()) =>
  defineCommand(
    'setup',
    {
      description:
        'Set up Montflow in a Git repository. Run without flags in a terminal for the wizard. Use --list, --plan, and --apply for noninteractive setup, and --check to verify the AGENTS.md rule.',
      output,
      config: {
        ...choices,
        dir: optionalString(
          'dir',
          'Target repository root. Defaults to the current Git repository.',
        ),
        list: optionalBoolean(
          'list',
          'Discover available domains and repository state without writing.',
        ),
        plan: optionalBoolean('plan', 'Preview explicit choices without writing.'),
        apply: optionalBoolean('apply', 'Apply and verify explicit choices without prompting.'),
        check: optionalBoolean(
          'check',
          'Verify the Montflow CLI rule in AGENTS.md without writing. Exits 1 when it is missing or stale.',
        ),
      },
    },
    (input) =>
      Effect.gen(function* () {
        const print = (rows: ReadonlyArray<SetupRow>) => respond(output, rows, input.output);

        if (input.output.human && input.output.json)
          return yield* Effect.fail(usage('--human and --json cannot be combined.', fix));

        const invalidField = input.output.fields?.find((name) => !Object.hasOwn(output, name));

        if (invalidField !== undefined)
          return yield* Effect.fail(usage(`Unknown output field: ${invalidField}.`, fix));

        if ([input.list, input.plan, input.apply, input.check].filter(Boolean).length > 1)
          return yield* Effect.fail(
            usage('Choose one of --list, --plan, --apply, or --check.', fix),
          );

        const domains = opt(input.domains);
        const interactive = !input.list && !input.plan && !input.apply && !input.check;

        if (
          interactive &&
          (!process.stdin.isTTY ||
            !process.stdout.isTTY ||
            domains !== undefined ||
            Option.isSome(input.pm) ||
            input.claudeSkills ||
            Option.isSome(input.skillsSource) ||
            Option.isSome(input.skillsInclude) ||
            Option.isSome(input.skillsExclude) ||
            Option.isSome(input.traitsPacks) ||
            input.role.length > 0 ||
            Option.isSome(input.workspace) ||
            Option.isSome(input.issue) ||
            Option.isSome(input.reference) ||
            Option.isSome(input.referenceRef) ||
            Option.isSome(input.referencePurpose) ||
            input.syncReferences ||
            input.worktreeCopy.length > 0 ||
            input.worktreeBootstrap.length > 0 ||
            input.output.json ||
            input.output.count ||
            input.output.fields !== undefined)
        )
          return yield* Effect.fail(
            usage(
              'Use --list to inspect setup, or pass --plan/--apply with --domains.',
              'mf setup --list --json',
            ),
          );

        if ((input.plan || input.apply) && domains === undefined)
          return yield* Effect.fail(
            usage('--domains is required with --plan or --apply.', 'mf setup --list --json'),
          );

        const path = yield* Path.Path;
        const fs = yield* FileSystem.FileSystem;
        const requestedDir = path.resolve(cwd, opt(input.dir) ?? '.');

        const dir = yield* repoRoot(requestedDir).pipe(
          Effect.mapError((error) => checkFailed(error, fix)),
        );

        if (
          Option.isSome(input.dir) &&
          (yield* fs
            .realPath(requestedDir)
            .pipe(Effect.mapError((error) => checkFailed(error.message, fix)))) !== dir
        ) {
          return yield* Effect.fail(usage(`Use the Git repository root with --dir (${dir}).`, fix));
        }

        let steps: ReadonlyArray<Step>;

        if (interactive || input.list) {
          const discovery = yield* discover(dir).pipe(
            Effect.mapError((error) => checkFailed(error, fix)),
          );

          if (input.list) return yield* print(discovery.rows);

          const confirmed = yield* wizard(dir, discovery, version).pipe(
            Effect.mapError((error) => usage(error, fix)),
          );

          if (Option.isNone(confirmed))
            return yield* print([
              {
                phase: 'apply',
                target: 'setup',
                status: 'cancelled',
                detail: 'No changes applied.',
              },
            ]);
          steps = confirmed.value;
        } else {
          const explicitPm = yield* parsePackageManager(opt(input.pm)).pipe(
            Effect.mapError((error) => usage(error, fix)),
          );

          const pm = yield* detectPackageManager(dir, explicitPm);

          if (input.check) {
            const { row, fix: repair } = yield* checkRule(dir, pm).pipe(
              Effect.mapError((error) => checkFailed(error, fix)),
            );

            yield* print([row]);

            if (row.status !== 'ok')
              return yield* Effect.fail(
                checkFailed(`The Montflow CLI rule in AGENTS.md is ${row.status}.`, repair),
              );

            return;
          }

          const selection = yield* parseChoices(
            {
              domains: domains ?? '',
              pm,
              claudeSkills: input.claudeSkills,
              skillsSource: opt(input.skillsSource),
              skillsInclude: opt(input.skillsInclude),
              skillsExclude: opt(input.skillsExclude),
              traitsPacks: opt(input.traitsPacks),
              role: input.role,
              workspace: opt(input.workspace),
              issue: opt(input.issue),
              reference: opt(input.reference),
              referenceRef: opt(input.referenceRef),
              referencePurpose: opt(input.referencePurpose),
              syncReferences: input.syncReferences,
              worktreeCopy: input.worktreeCopy,
              worktreeBootstrap: input.worktreeBootstrap,
            },
            dir,
          ).pipe(Effect.mapError((error) => usage(error, fix)));

          steps = yield* planSetup(dir, selection, version).pipe(
            Effect.mapError((error) => checkFailed(error, fix)),
          );
        }

        if (input.plan) return yield* print(steps.map((step) => stepRow(step, 'planned')));

        const report: Array<SetupRow> = [];

        for (const step of steps) {
          const result = yield* Effect.result(runStep(step, dir, version));
          const row = stepRow(step, Result.isSuccess(result) ? 'ok' : 'failed');
          report.push(
            Result.isSuccess(result) ? row : { ...row, detail: `${row.detail}\n${result.failure}` },
          );

          if (row.status === 'failed' && row.phase === 'apply') break;
        }

        yield* print(report);
        const failed = report.filter((row) => row.status === 'failed');

        if (failed.length > 0) {
          return yield* Effect.fail(
            checkFailed(
              `Setup failed in ${[...new Set(failed.map((row) => row.target))].join(', ')}. See the failed steps for details.`,
              'Resolve the reported failure and rerun the same setup command.',
            ),
          );
        }
      }),
  );
