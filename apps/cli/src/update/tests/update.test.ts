import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { ConfigProvider, Effect, FileSystem, Path, Schema } from 'effect';
import { runCli } from '../../modules/index.ts';
import type { CommandInvocation, CommandResult, CommandRunner } from '../../packages/engines.ts';
import { updateCommand } from '../command.ts';
import { type InstalledPackage, classify, planUpdate } from '../plan.ts';

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));

/** The fake registry packages that ship an `artifacts.json`. */
const SHIPS_ARTIFACTS = new Set(['@montflow/skills', '@montflow/mode']);

const MANIFEST = `{
  "name": "consumer",
  "dependencies": {
    "@montflow/cli": "^1.0.0",
    "left-pad": "^1.3.0"
  },
  "devDependencies": {
    "@montflow/core": "^3.0.1",
    "@montflow/mode": "1.0.0",
    "@montflow/skills": "~1.0.0",
    "@montflow/traits": "workspace:*",
    "@montflow/worktree": ">=1.0.0"
  }
}
`;

const BUMPED = `{
  "name": "consumer",
  "dependencies": {
    "@montflow/cli": "^1.1.0",
    "left-pad": "^1.3.0"
  },
  "devDependencies": {
    "@montflow/core": "^3.0.1",
    "@montflow/mode": "1.1.0",
    "@montflow/skills": "~1.1.0",
    "@montflow/traits": "workspace:*",
    "@montflow/worktree": ">=1.1.0"
  }
}
`;

const ok = (stdout = ''): CommandResult => ({ exitCode: 0, stdout, stderr: '' });

/** Write `node_modules/<name>` at `version`, as the registry tarball would hold it. */
const writePackage = (modules: string, name: string, version: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = `${modules}/${name}`;
    yield* fs.makeDirectory(`${dir}/dist`, { recursive: true });

    yield* fs.writeFileString(
      `${dir}/package.json`,
      name === '@montflow/cli'
        ? encode({ name, version, bin: { mf: './dist/mf.js' } })
        : encode({ name, version }),
    );

    if (name === '@montflow/cli') yield* fs.writeFileString(`${dir}/dist/mf.js`, '');

    if (SHIPS_ARTIFACTS.has(name)) yield* fs.writeFileString(`${dir}/artifacts.json`, '{}');
  });

const Dependencies = Schema.fromJsonString(
  Schema.Struct({
    dependencies: Schema.Record(Schema.String, Schema.String),
    devDependencies: Schema.Record(Schema.String, Schema.String),
  }),
);

/** What a plain install does: put every registry spec of package.json into node_modules. */
const installFromManifest = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    const manifest = Schema.decodeUnknownSync(Dependencies)(
      yield* fs.readFileString(`${dir}/package.json`),
    );

    for (const [name, spec] of Object.entries({
      ...manifest.dependencies,
      ...manifest.devDependencies,
    })) {
      const version = /^(?:\^|~|>=)?(\d+\.\d+\.\d+)$/u.exec(spec)?.[1];

      if (version !== undefined) yield* writePackage(`${dir}/node_modules`, name, version);
    }
  });

type Doctor = (domain: string, run: number) => CommandResult;

/**
 * A package manager and a newly installed `mf`, faked: an install writes
 * node_modules, a global add writes the global root, and a doctor run returns
 * what `doctor` prints for the domain on its nth run.
 */
const world = (doctor: Doctor, install: () => CommandResult = () => ok()) => {
  const calls: Array<CommandInvocation> = [];
  const runs = new Map<string, number>();

  const runner: CommandRunner = (invocation) =>
    Effect.gen(function* () {
      calls.push(invocation);

      if (invocation.command === process.execPath) {
        const domain = invocation.args[2] ?? '';
        const run = (runs.get(domain) ?? 0) + 1;
        runs.set(domain, run);

        return doctor(domain, run);
      }

      const result = install();

      if (result.exitCode !== 0) return result;

      if (invocation.args[0] === 'install') yield* installFromManifest(invocation.cwd);

      if (invocation.args.includes('--global')) {
        const root = `${invocation.cwd}/home/.bun/install/global/node_modules`;

        for (const pkg of invocation.args.filter((arg) => arg.startsWith('@montflow/'))) {
          const at = pkg.lastIndexOf('@');
          yield* writePackage(root, pkg.slice(0, at), pkg.slice(at + 1));
        }
      }

      return result;
    }).pipe(Effect.provide(NodeServices.layer), Effect.orDie);

  return { calls, runner };
};

/** One doctor record, with the fields every domain's `doctor --json` prints. */
const record = (kind: string, name: string, status: string, state: string, detail: string) => ({
  kind,
  name,
  status,
  state,
  detail,
  target: `.agents/${name}`,
});

const KEPT =
  'retired in 1.1.0, but edited locally: kept. Move it to your own artifact or delete it';

/** Doctor output across a release that adds, repairs, retires, and keeps artifacts. */
const releaseDoctor: Doctor = (domain, run) => {
  const first = run === 1;

  if (domain === 'mode') {
    return ok(
      encode([
        record('skill', 'mf-mode-new', first ? 'installed' : 'present', 'managed', 'installed'),
        record('skill', 'mf-mode', 'present', 'managed', 'up to date'),
        record(
          'playbook',
          'feature',
          first ? 'repaired' : 'present',
          'managed',
          'rewrote PLAYBOOK.md',
        ),
        ...(first
          ? [
              record(
                'principle',
                'make-operations-idempotent',
                'removed',
                'orphan',
                'deleted: retired in 1.1.0',
              ),
            ]
          : []),
      ]),
    );
  }

  return ok(
    encode([
      record('', '', 'repaired', '', 'a check record, not an artifact'),
      record('skill', 'mf-skills-old', 'present', 'orphan', KEPT),
      record(
        'skill',
        'my-own-skill',
        'present',
        'user',
        'not installed by montflow; never touched',
      ),
    ]),
  );
};

/** A consumer repo on 1.0.0 with npm's lockfile, its node_modules installed. */
const consumer = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const dir = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-update-' });
  yield* fs.writeFileString(`${dir}/package.json`, MANIFEST);
  yield* fs.writeFileString(`${dir}/package-lock.json`, '{}\n');
  yield* installFromManifest(dir);

  return dir;
});

/** Every file under `dir` with its text, so two snapshots are equal only when no byte changed. */
const snapshot = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const entries = (yield* fs.readDirectory(dir, { recursive: true })).toSorted();

    return yield* Effect.forEach(entries, (entry) =>
      fs
        .stat(path.join(dir, entry))
        .pipe(
          Effect.flatMap((info) =>
            info.type === 'File'
              ? fs.readFileString(path.join(dir, entry)).pipe(Effect.map((text) => [entry, text]))
              : Effect.succeed([entry, info.type]),
          ),
        ),
    );
  });

const mfUpdate = (runner: CommandRunner, args: ReadonlyArray<string>) =>
  runCli(updateCommand({ runner, registry: () => Effect.succeed('1.1.0') }), args, {
    version: '0.0.0-test',
    program: 'mf update',
  });

const lines = (text: string) => text.trimEnd().split('\n');

const doctorCall = (dir: string, domain: string): CommandInvocation => ({
  command: process.execPath,
  args: [
    `${dir}/node_modules/@montflow/cli/dist/mf.js`,
    '--no-update-check',
    domain,
    'doctor',
    '--dir',
    dir,
    '--json',
  ],
  cwd: dir,
});

const UPDATED_PACKAGES = [
  'record=package name=@montflow/cli change=updated from=1.0.0 to=1.1.0 kind="" detail=dependencies',
  'record=package name=@montflow/core change=skipped from=^3.0.1 to="" kind="" detail="releases on its own version"',
  'record=package name=@montflow/mode change=updated from=1.0.0 to=1.1.0 kind="" detail=devDependencies',
  'record=package name=@montflow/skills change=updated from=1.0.0 to=1.1.0 kind="" detail=devDependencies',
  'record=package name=@montflow/traits change=skipped from=workspace:* to="" kind="" detail="workspace: spec, not a registry install"',
  'record=package name=@montflow/worktree change=updated from=1.0.0 to=1.1.0 kind="" detail=devDependencies',
];

Vitest.layer(NodeServices.layer)('mf update', (it) => {
  it.effect(
    '--check plans every registry package, skips the rest, and writes and runs nothing',
    () =>
      Effect.gen(function* () {
        const dir = yield* consumer;
        const before = yield* snapshot(dir);
        const { calls, runner } = world(releaseDoctor);

        const result = yield* mfUpdate(runner, ['--check', '--dir', dir]);

        Vitest.expect(result.exitCode).toBe(0);
        Vitest.expect(lines(result.stdout)).toEqual([
          ...UPDATED_PACKAGES.map((line) => line.replace('change=updated', 'change=planned')),
          'record=summary name=local change=planned from=1.0.0 to=1.1.0 kind="" detail="packages=4 added=0 updated=0 removed=0 kept=0"',
        ]);
        Vitest.expect(calls).toEqual([]);
        Vitest.expect(yield* snapshot(dir)).toEqual(before);
      }).pipe(Effect.scoped),
  );

  it.effect('apply rewrites each spec in its own section with its own range prefix', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* consumer;

      yield* mfUpdate(world(releaseDoctor).runner, ['--dir', dir]);

      Vitest.expect(yield* fs.readFileString(`${dir}/package.json`)).toBe(BUMPED);
    }).pipe(Effect.scoped),
  );

  it.effect(
    'apply runs one install with the detected manager, then the installed mf once per artifact domain',
    () =>
      Effect.gen(function* () {
        const dir = yield* consumer;
        const { calls, runner } = world(releaseDoctor);

        yield* mfUpdate(runner, ['--dir', dir]);

        Vitest.expect(calls).toEqual([
          { command: 'npm', args: ['install'], cwd: dir },
          doctorCall(dir, 'mode'),
          doctorCall(dir, 'skills'),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect('reports doctor records as added, updated, removed, and kept, then the summary', () =>
    Effect.gen(function* () {
      const dir = yield* consumer;

      const result = yield* mfUpdate(world(releaseDoctor).runner, ['--dir', dir]);

      Vitest.expect(result.exitCode).toBe(0);
      Vitest.expect(lines(result.stdout)).toEqual([
        ...UPDATED_PACKAGES,
        'record=artifact name=mf-mode-new change=added from="" to="" kind=skill detail=installed',
        'record=artifact name=feature change=updated from="" to="" kind=playbook detail="rewrote PLAYBOOK.md"',
        'record=artifact name=make-operations-idempotent change=removed from="" to="" kind=principle detail="deleted: retired in 1.1.0"',
        `record=artifact name=mf-skills-old change=kept from="" to="" kind=skill detail="${KEPT}"`,
        'record=summary name=local change=updated from=1.0.0 to=1.1.0 kind="" detail="packages=4 added=1 updated=1 removed=1 kept=1"',
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect('a second run installs and writes nothing and reports no change', () =>
    Effect.gen(function* () {
      const dir = yield* consumer;
      const { calls, runner } = world(releaseDoctor);
      yield* mfUpdate(runner, ['--dir', dir]);
      const after = yield* snapshot(dir);
      calls.length = 0;

      const second = yield* mfUpdate(runner, ['--dir', dir]);

      Vitest.expect(second.exitCode).toBe(0);
      Vitest.expect(calls).toEqual([doctorCall(dir, 'mode'), doctorCall(dir, 'skills')]);
      Vitest.expect(yield* snapshot(dir)).toEqual(after);
      Vitest.expect(
        lines(second.stdout).filter((line) => !line.includes('change=skipped')),
      ).toEqual([
        'record=package name=@montflow/cli change=current from=1.1.0 to=1.1.0 kind="" detail=dependencies',
        'record=package name=@montflow/mode change=current from=1.1.0 to=1.1.0 kind="" detail=devDependencies',
        'record=package name=@montflow/skills change=current from=1.1.0 to=1.1.0 kind="" detail=devDependencies',
        'record=package name=@montflow/worktree change=current from=1.1.0 to=1.1.0 kind="" detail=devDependencies',
        `record=artifact name=mf-skills-old change=kept from="" to="" kind=skill detail="${KEPT}"`,
        'record=summary name=local change=current from=1.1.0 to=1.1.0 kind="" detail="packages=4 added=0 updated=0 removed=0 kept=1"',
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect('a failed install exits 1, runs no doctor, and leaves package.json as it was', () =>
    Effect.gen(function* () {
      const dir = yield* consumer;
      const before = yield* snapshot(dir);

      const { calls, runner } = world(releaseDoctor, () => ({
        exitCode: 1,
        stdout: '',
        stderr: 'npm error 404 No match found for version 1.1.0\n',
      }));

      const result = yield* mfUpdate(runner, ['--dir', dir]);

      Vitest.expect(result.exitCode).toBe(1);
      Vitest.expect(result.stdout).toBe('');
      Vitest.expect(result.stderr).toBe(
        `error: \`npm install\` exited with code 1:\nnpm error 404 No match found for version 1.1.0\nfix: mf update --to 1.1.0 --dir ${dir}\n`,
      );
      Vitest.expect(calls).toEqual([{ command: 'npm', args: ['install'], cwd: dir }]);
      Vitest.expect(yield* snapshot(dir)).toEqual(before);
    }).pipe(Effect.scoped),
  );

  it.effect('a blocked doctor exits 1 with its error and fix line after the records', () =>
    Effect.gen(function* () {
      const dir = yield* consumer;

      const { runner } = world((domain, run) =>
        domain === 'skills'
          ? {
              exitCode: 1,
              stdout: encode([
                record('skill', 'mf-skills-create', 'blocked', 'managed', 'cannot write'),
              ]),
              stderr:
                'error: skills are not usable: mf-skills-create blocked\nfix: chmod u+w .agents/skills\n',
            }
          : releaseDoctor(domain, run),
      );

      const result = yield* mfUpdate(runner, ['--dir', dir]);

      Vitest.expect(result.exitCode).toBe(1);
      Vitest.expect(lines(result.stdout).at(-1)).toBe(
        'record=summary name=local change=updated from=1.0.0 to=1.1.0 kind="" detail="packages=4 added=1 updated=1 removed=1 kept=0"',
      );
      Vitest.expect(result.stderr).toBe(
        'error: mf skills doctor exited with code 1: skills are not usable: mf-skills-create blocked\nfix: chmod u+w .agents/skills\n',
      );
    }).pipe(Effect.scoped),
  );

  it.effect('--global adds name@version to the global install and runs the global mf', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const dir = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-update-global-' });
      const root = `${dir}/home/.bun/install/global/node_modules`;
      yield* writePackage(root, '@montflow/cli', '1.0.0');
      yield* writePackage(root, '@montflow/skills', '1.0.0');
      const { calls, runner } = world(releaseDoctor);

      const result = yield* mfUpdate(runner, ['--global', '--pm', 'bun', '--dir', dir]).pipe(
        Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown({ HOME: `${dir}/home` }))),
      );

      Vitest.expect(result.exitCode).toBe(0);
      Vitest.expect(calls).toEqual([
        {
          command: 'bun',
          args: ['add', '--global', '@montflow/cli@1.1.0', '@montflow/skills@1.1.0'],
          cwd: dir,
        },
        {
          ...doctorCall(dir, 'skills'),
          args: [`${root}/@montflow/cli/dist/mf.js`, ...doctorCall(dir, 'skills').args.slice(1)],
        },
      ]);
      Vitest.expect(lines(result.stdout).at(0)).toBe(
        'record=package name=@montflow/cli change=updated from=1.0.0 to=1.1.0 kind="" detail=global',
      );
    }).pipe(Effect.scoped),
  );
});

/** The plan tag for one package at `spec`, updated to 1.1.0. */
const planned = (spec: string, name = '@montflow/skills') =>
  planUpdate({
    scope: 'local',
    dir: '/repo',
    packageManager: 'bun',
    target: '1.1.0',
    installed: [{ name, section: 'dependencies', spec } satisfies InstalledPackage],
  }).packages[0]?._tag;

const classified = (status: string, state: string) =>
  classify({ kind: 'skill', name: 'x', status, state, detail: '' });

Vitest.describe('planUpdate', () => {
  Vitest.it('skips specs that are not a registry version of the release group', () => {
    Vitest.expect(planned('file:../skills')).toBe('Skipped');
    Vitest.expect(planned('link:../skills')).toBe('Skipped');
    Vitest.expect(planned('latest')).toBe('Skipped');
    Vitest.expect(planned('github:montflow/montflow')).toBe('Skipped');
    Vitest.expect(planned('^3.0.1', '@montflow/core')).toBe('Skipped');
  });

  Vitest.it('bumps an older version and keeps the target version', () => {
    Vitest.expect(planned('^1.0.0')).toBe('Bump');
    Vitest.expect(planned('1.2.0')).toBe('Bump');
    Vitest.expect(planned('~1.1.0')).toBe('Current');
  });
});

Vitest.describe('classify', () => {
  Vitest.it('maps doctor statuses to changes and ignores what changed nothing', () => {
    Vitest.expect(classified('installed', 'managed')).toBe('added');
    Vitest.expect(classified('repaired', 'edited')).toBe('updated');
    Vitest.expect(classified('removed', 'orphan')).toBe('removed');
    Vitest.expect(classified('present', 'orphan')).toBe('kept');
    Vitest.expect(classified('present', 'managed')).toBeUndefined();
    Vitest.expect(classified('present', 'user')).toBeUndefined();
  });
});
