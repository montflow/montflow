import { Effect, Option, Path } from 'effect';
import { UpdateCheck } from '@montflow/version';
import { optionalBoolean, optionalString } from '@montflow/version/cli';
import {
  checkFailed,
  defineCommand,
  resolveOutputFields,
  respond,
  usage,
} from '../modules/index.ts';
import {
  type CommandRunner,
  defaultCommandRunner,
  parsePackageManager,
} from '../packages/engines.ts';
import { npmRegistry, type RegistryProbe, update } from './apply.ts';
import { UPDATE_OUTPUT, UpdateResult, reportRows } from './plan.ts';

export interface UpdateDependencies {
  readonly cwd?: string | undefined;
  readonly runner?: CommandRunner | undefined;
  readonly registry?: RegistryProbe | undefined;
}

export const updateCommand = (dependencies?: UpdateDependencies) =>
  defineCommand(
    'update',
    {
      description:
        "Move every installed @montflow/* package to one version, then run each domain's doctor with the newly installed mf. One record per package and per artifact change, then a summary.",
      output: UPDATE_OUTPUT,
      config: {
        to: optionalString(
          'to',
          'Target version. Defaults to the latest @montflow/cli on the npm registry.',
        ),
        check: optionalBoolean(
          'check',
          'Print the plan. Write nothing, install nothing, run no doctor.',
        ),
        global: optionalBoolean('global', 'Update the global install instead of the project.'),
        dir: optionalString(
          'dir',
          'Project root that holds package.json. Defaults to the working directory.',
        ),
        pm: optionalString('pm', 'Package manager: bun or npm. Auto-detected when omitted.'),
      },
    },
    (input) =>
      Effect.gen(function* () {
        yield* resolveOutputFields(UPDATE_OUTPUT, input.output);

        const path = yield* Path.Path;

        const dir = path.resolve(
          dependencies?.cwd ?? process.cwd(),
          Option.getOrElse(input.dir, () => '.'),
        );

        const to = Option.getOrUndefined(input.to);

        if (to !== undefined && UpdateCheck.parseSemVer(to) === undefined) {
          return yield* Effect.fail(
            usage(`--to needs a version such as 1.2.0, not '${to}'`, 'mf update --help'),
          );
        }

        const pm = yield* parsePackageManager(Option.getOrUndefined(input.pm)).pipe(
          Effect.mapError((message) => usage(message, 'mf update --help')),
        );

        const result = yield* update({
          dir,
          to,
          check: input.check,
          global: input.global,
          pm,
          runner: dependencies?.runner ?? defaultCommandRunner,
          registry: dependencies?.registry ?? npmRegistry,
        });

        yield* respond(UPDATE_OUTPUT, reportRows(result), input.output);

        const failed = UpdateResult.$is('Applied')(result)
          ? result.doctors.flatMap((doctor) =>
              doctor.failure === undefined ? [] : [doctor.failure],
            )
          : [];

        const first = failed[0];

        if (first !== undefined) {
          return yield* Effect.fail(
            checkFailed(failed.map((failure) => failure.message).join('\n'), first.fix),
          );
        }
      }),
  );
