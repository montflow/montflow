import { Effect, FileSystem, Option, Path, Predicate, Result, Schema } from 'effect';
import { FetchHttpClient, HttpClient, HttpClientResponse, HttpIncomingMessage } from 'effect/http';
import { bunGlobalRoot, findPackageDir, npmGlobalRoot } from '../loader/lazy-load.ts';
import { checkFailed } from '../modules/index.ts';
import {
  buildInstallCommand,
  type CommandInvocation,
  type CommandRunner,
  detectPackageManager,
  type PackageManager,
} from '../packages/engines.ts';
import { type DomainId, resolveDomain } from '../registry/domains.ts';
import {
  type DoctorOutcome,
  type InstalledPackage,
  type Scope,
  type UpdatePlan,
  UpdateResult,
  artifactOutcomes,
  bumps,
  managed,
  planUpdate,
  rewriteManifest,
} from './plan.ts';

/** Reads the latest published version of a package. Injectable so tests never hit the network. */
export type RegistryProbe = (packageName: string) => Effect.Effect<string, string>;

const CLI_PACKAGE = '@montflow/cli';

const MONTFLOW_SCOPE = '@montflow/';

const ARTIFACTS_FILE = 'artifacts.json';

const LatestManifest = Schema.Struct({ version: Schema.String });

export const npmRegistry: RegistryProbe = (packageName) =>
  HttpClient.get(`https://registry.npmjs.org/${packageName}/latest`).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap(HttpIncomingMessage.schemaBodyJson(LatestManifest)),
    Effect.map((manifest) => manifest.version),
    Effect.timeout('10 seconds'),
    Effect.provide(FetchHttpClient.layer),
    Effect.mapError(
      (error) => `cannot read the latest ${packageName} from the npm registry: ${error.message}`,
    ),
  );

const RootManifest = Schema.fromJsonString(
  Schema.Struct({
    dependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
    devDependencies: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
  }),
);

const InstalledManifest = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.String,
    bin: Schema.optionalKey(
      Schema.Union([Schema.String, Schema.Record(Schema.String, Schema.String)]),
    ),
  }),
);

/** The fields every domain's `doctor --json` record carries. Other fields are ignored. */
const DoctorRecords = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      kind: Schema.String,
      name: Schema.String,
      status: Schema.String,
      state: Schema.String,
      detail: Schema.String,
    }),
  ),
);

const SECTIONS: ReadonlyArray<'dependencies' | 'devDependencies'> = [
  'dependencies',
  'devDependencies',
];

/** The global `node_modules` the package manager installs into. */
const globalRoot = (pm: PackageManager) =>
  Effect.gen(function* () {
    const root = pm === 'bun' ? yield* bunGlobalRoot : yield* npmGlobalRoot();

    if (root === undefined) {
      return yield* Effect.fail(
        checkFailed('cannot find the global npm root', 'npm root --global'),
      );
    }

    return root;
  });

/** Where the installed packages live: the project, or a global `node_modules`. */
interface Location {
  readonly dir: string;
  /** The global `node_modules`; undefined for a local install. */
  readonly root: string | undefined;
}

const packageDir = (location: Location, name: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;

    return location.root === undefined
      ? yield* findPackageDir(path.join(location.dir, 'package.json'), name)
      : path.join(location.root, name);
  });

const readInstalled = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const text = yield* fs.readFileString(path.join(dir, 'package.json'));

    return yield* Schema.decodeUnknownEffect(InstalledManifest)(text);
  });

/**
 * The `@montflow/*` packages the location holds: the root package.json
 * `dependencies` and `devDependencies` of a project, or every package in the
 * global `@montflow` folder.
 */
const discover = (location: Location) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    if (location.root !== undefined) {
      const scopeDir = path.join(location.root, '@montflow');
      const names = yield* fs.readDirectory(scopeDir).pipe(Effect.orElseSucceed(() => []));

      const found = yield* Effect.forEach(names.toSorted(), (name) =>
        readInstalled(path.join(scopeDir, name)).pipe(
          Effect.map((manifest): InstalledPackage => ({
            name: `${MONTFLOW_SCOPE}${name}`,
            section: 'global',
            spec: manifest.version,
          })),
          Effect.option,
        ),
      );

      return found.flatMap(Option.toArray);
    }

    const file = path.join(location.dir, 'package.json');

    const manifest = yield* fs.readFileString(file).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(RootManifest)),
      Effect.mapError((error) =>
        checkFailed(`cannot read ${file}: ${error.message}`, `mf setup --dir ${location.dir}`),
      ),
    );

    return SECTIONS.flatMap((section) =>
      Object.entries(manifest[section] ?? {}).flatMap(([name, spec]): Array<InstalledPackage> =>
        name.startsWith(MONTFLOW_SCOPE) ? [{ name, section, spec }] : [],
      ),
    );
  });

const commandLine = (invocation: CommandInvocation): string =>
  [invocation.command, ...invocation.args].join(' ');

const rerun = (plan: UpdatePlan): string =>
  `mf update --to ${plan.target}${plan.scope === 'global' ? ' --global' : ''} --dir ${plan.dir}`;

const runOrFail = (runner: CommandRunner, invocation: CommandInvocation, fix: string) =>
  runner(invocation).pipe(
    Effect.mapError((message) => checkFailed(message, fix)),
    Effect.flatMap((outcome) => {
      if (outcome.exitCode === 0) return Effect.void;

      const detail = outcome.stderr.trim() || outcome.stdout.trim();

      return Effect.fail(
        checkFailed(
          `\`${commandLine(invocation)}\` exited with code ${outcome.exitCode}${detail === '' ? '' : `:\n${detail}`}`,
          fix,
        ),
      );
    }),
  );

/**
 * Move the bumped packages to the target. A project gets its specs rewritten
 * in place and one plain install, and gets its package.json back when the
 * install fails. A global install gets one global add of `name@version`.
 * Nothing runs when no package moves.
 */
const install = (plan: UpdatePlan, runner: CommandRunner) =>
  Effect.gen(function* () {
    const moved = bumps(plan);

    if (moved.length === 0) return;

    const pm = plan.packageManager;

    if (plan.scope === 'global') {
      const names = moved.map((pkg) => `${pkg.name}@${pkg.to}`);

      return yield* runOrFail(
        runner,
        buildInstallCommand(pm, 'global', names, plan.dir),
        rerun(plan),
      );
    }

    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(plan.dir, 'package.json');
    const before = yield* fs.readFileString(file);
    yield* fs.writeFileString(file, rewriteManifest(before, plan));

    yield* runOrFail(runner, { command: pm, args: ['install'], cwd: plan.dir }, rerun(plan)).pipe(
      Effect.tapError(() => fs.writeFileString(file, before)),
    );
  }).pipe(
    Effect.catchTag('PlatformError', (error) =>
      Effect.fail(checkFailed(error.message, rerun(plan))),
    ),
  );

/**
 * The `mf` script of the installed `@montflow/cli`, which must be at the target
 * version: doctor runs in the new code, never in this process.
 */
const installedMf = (plan: UpdatePlan, location: Location) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;

    const fix = commandLine(
      buildInstallCommand(
        plan.packageManager,
        plan.scope,
        [`${CLI_PACKAGE}@${plan.target}`],
        plan.dir,
      ),
    );

    const dir = yield* packageDir(location, CLI_PACKAGE);

    const manifest =
      dir === undefined
        ? undefined
        : yield* readInstalled(dir).pipe(Effect.orElseSucceed(() => undefined));

    if (dir === undefined || manifest === undefined) {
      return yield* Effect.fail(checkFailed(`${CLI_PACKAGE} is not installed`, fix));
    }

    if (manifest.version !== plan.target) {
      return yield* Effect.fail(
        checkFailed(`the installed ${CLI_PACKAGE} is ${manifest.version}, not ${plan.target}`, fix),
      );
    }

    const entry = Predicate.isString(manifest.bin) ? manifest.bin : manifest.bin?.['mf'];
    const script = entry === undefined ? undefined : path.resolve(dir, entry);

    if (
      script === undefined ||
      !(yield* fs.exists(script).pipe(Effect.orElseSucceed(() => false)))
    ) {
      return yield* Effect.fail(
        checkFailed(`the installed ${CLI_PACKAGE} at ${dir} has no mf script`, fix),
      );
    }

    return script;
  });

/** The domains to doctor: each managed package that ships an `artifacts.json`. */
const artifactDomains = (plan: UpdatePlan, location: Location) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const shipping = yield* Effect.filter(managed(plan), (pkg) =>
      packageDir(location, pkg.name).pipe(
        Effect.flatMap((dir) =>
          dir === undefined ? Effect.succeed(false) : fs.exists(path.join(dir, ARTIFACTS_FILE)),
        ),
        Effect.orElseSucceed(() => false),
      ),
    );

    return shipping.flatMap((pkg) => {
      const spec = resolveDomain(pkg.name);

      return spec === undefined ? [] : [spec.id];
    });
  });

const lineAfter = (text: string, prefix: string): string | undefined =>
  text
    .split('\n')
    .find((line) => line.startsWith(prefix))
    ?.slice(prefix.length)
    .trim();

/**
 * Run `<mf> <domain> doctor --dir <dir> --json` as a child process and
 * classify what it printed. A non-zero exit keeps the records it printed and
 * carries its `error:` and `fix:` lines.
 */
const runDoctor = (runner: CommandRunner, mf: string, domain: DomainId, dir: string) =>
  Effect.gen(function* () {
    const invocation: CommandInvocation = {
      command: process.execPath,
      args: [mf, '--no-update-check', domain, 'doctor', '--dir', dir, '--json'],
      cwd: dir,
    };

    const fix = `mf ${domain} doctor --dir ${dir}`;
    const ran = yield* runner(invocation).pipe(Effect.result);

    if (Result.isFailure(ran)) {
      return {
        domain,
        artifacts: [],
        failure: { message: ran.failure, fix },
      } satisfies DoctorOutcome;
    }

    const { exitCode, stdout, stderr } = ran.success;

    const records = yield* Schema.decodeUnknownEffect(DoctorRecords)(stdout.trim() || '[]').pipe(
      Effect.orElseSucceed(() => undefined),
    );

    const artifacts = artifactOutcomes(records ?? []);

    if (exitCode === 0 && records !== undefined) {
      return { domain, artifacts } satisfies DoctorOutcome;
    }

    const said = lineAfter(stderr, 'error:') ?? (stderr.trim() || stdout.trim());

    return {
      domain,
      artifacts,
      failure: {
        message:
          exitCode === 0
            ? `mf ${domain} doctor printed records that update cannot read: ${said}`
            : `mf ${domain} doctor exited with code ${exitCode}: ${said}`,
        fix: lineAfter(stderr, 'fix:') ?? fix,
      },
    } satisfies DoctorOutcome;
  });

/**
 * Every domain doctor, one at a time: each one rewrites `lock.json`.
 * @returns one outcome per domain that ships artifacts
 */
const runDoctors = (plan: UpdatePlan, location: Location, runner: CommandRunner) =>
  Effect.gen(function* () {
    const domains = yield* artifactDomains(plan, location);

    if (domains.length === 0) return [];

    const mf = yield* installedMf(plan, location);

    return yield* Effect.forEach(domains, (domain) => runDoctor(runner, mf, domain, plan.dir));
  });

export interface UpdateOptions {
  readonly dir: string;
  /** A validated version, or undefined for the registry's latest `@montflow/cli`. */
  readonly to: string | undefined;
  readonly check: boolean;
  readonly global: boolean;
  readonly pm: PackageManager | undefined;
  readonly runner: CommandRunner;
  readonly registry: RegistryProbe;
}

/**
 * Plan the update; unless `check` is set, install it and run each domain's
 * doctor with the newly installed `mf`.
 */
export const update = (options: UpdateOptions) =>
  Effect.gen(function* () {
    const scope: Scope = options.global ? 'global' : 'local';
    const packageManager = yield* detectPackageManager(options.dir, options.pm);
    const root = options.global ? yield* globalRoot(packageManager) : undefined;
    const location: Location = { dir: options.dir, root };
    const installed = yield* discover(location);

    if (installed.length === 0) {
      return yield* Effect.fail(
        options.global
          ? checkFailed(
              'no @montflow/* package is installed globally',
              commandLine(
                buildInstallCommand(packageManager, 'global', [CLI_PACKAGE], options.dir),
              ),
            )
          : checkFailed(
              `${options.dir}/package.json lists no @montflow/* package`,
              `mf setup --dir ${options.dir}`,
            ),
      );
    }

    const target =
      options.to ??
      (yield* options
        .registry(CLI_PACKAGE)
        .pipe(Effect.mapError((message) => checkFailed(message, 'mf update --to <version>'))));

    const plan = planUpdate({ scope, dir: options.dir, packageManager, target, installed });

    if (options.check) return UpdateResult.Checked({ plan });

    yield* install(plan, options.runner);

    return UpdateResult.Applied({
      plan,
      doctors: yield* runDoctors(plan, location, options.runner),
    });
  });
