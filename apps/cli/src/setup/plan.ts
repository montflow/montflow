import { Data, Effect, FileSystem, Option, Path, Predicate, Schema, Stream } from 'effect';
import { ChildProcess } from 'effect/process';
import { resolvePackageManifest } from '../loader/lazy-load.ts';
import {
  buildInstallCommand,
  detectPackageManager,
  type CommandInvocation,
} from '../packages/engines.ts';
import { INSTALLABLE_DOMAINS, type DomainId } from '../registry/domains.ts';
import { dependencies, type SetupChoices } from './options.ts';

const WORKSPACE = '.agents/@montflow/mode/workspace.json';

const ROLES = '.agents/@montflow/mode/roles.json';

const WORKTREE = '.agents/@montflow/worktree.json';

const REFERENCES = '.agents/@montflow/references';

const CLAUDE_LINK = '.claude/skills';

const SKILLS_TARGET = '../.agents/skills';

const CLI_PACKAGE = '@montflow/cli';

const stores: Partial<Record<DomainId, string>> = {
  skills: '.agents/skills',
  profiles: '.agents/@montflow/profiles',
  prompts: '.agents/@montflow/prompts',
  mode: WORKSPACE,
  principles: '.agents/@montflow/principles',
  playbooks: '.agents/@montflow/playbooks',
  references: REFERENCES,
  worktree: WORKTREE,
  wiki: 'wiki',
};

const setupDetails: Partial<Record<DomainId, string>> = {
  skills:
    'Install packaged skills. Optionally sync standalone skills from a checkout or link Claude Code.',
  mode: 'Install Mode artifacts. Optionally set roles and provider presets. Provider and harness binaries are separate prerequisites.',
  principles: 'Install the principles shipped by Mode and verify the store.',
  playbooks: 'Install the playbooks shipped by Mode and verify their dependencies.',
  references:
    'Initialize the store and ignore local clones. Registration and materialization require Git and network access.',
  worktree:
    'Wire package.json postinstall to run worktree hydration. Optionally declare files to copy and bootstrap commands.',
  wiki: 'Verify existing root and package wikis without writing pages.',
};

export interface SetupRow {
  readonly phase: string;
  readonly target: string;
  readonly status: string;
  readonly detail: string;
}

export type Step = Data.TaggedEnum<{
  install: { readonly invocation: CommandInvocation };
  run: {
    readonly domain: DomainId;
    readonly args: ReadonlyArray<string>;
    readonly verify?: true;
    readonly description?: string;
  };
  write: {
    readonly file: string;
    readonly before?: string | undefined;
    readonly text: string;
  };
  mkdir: { readonly file: string };
  link: { readonly file: string; readonly to: string };
}>;

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const encodePretty = Schema.encodeSync(Schema.fromJsonString(Schema.Json, { space: 2 }));

export const Step = Data.taggedEnum<Step>();

const detailOf = Step.$match({
  install: ({ invocation }) => [invocation.command, ...invocation.args].join(' '),
  run: ({ description, domain, args }) =>
    description ??
    ['mf', domain, ...args.map((arg) => (/\s/.test(arg) ? encode(arg) : arg))].join(' '),
  write: ({ file, text }) => {
    if (file === 'AGENTS.md') return 'Add Montflow instructions';

    if (file === '.gitignore') return 'Ignore /node_modules/';

    return text.trim();
  },
  mkdir: ({ file }) => `Create ${file}`,
  link: ({ file, to }) => `${file} -> ${to}`,
});

const targetOf = Step.$match({
  run: ({ domain }) => domain,
  install: () => 'packages',
  link: ({ file }) => file,
  mkdir: ({ file }) => file,
  write: ({ file }) => file,
});

export const stepRow = (step: Step, status: string): SetupRow => ({
  phase: Step.$is('run')(step) && step.verify ? 'verify' : 'apply',
  target: targetOf(step),
  status,
  detail: detailOf(step),
});

const maybe = <A>(value: Effect.Effect<A, import('effect/PlatformError').PlatformError>) =>
  value.pipe(
    Effect.catch((error) =>
      Predicate.isTagged(error.reason, 'NotFound')
        ? Effect.succeed(undefined)
        : Effect.fail(error.message),
    ),
  );

const info = (file: string) => FileSystem.FileSystem.use((fs) => maybe(fs.stat(file)));

const linkTarget = (file: string) =>
  FileSystem.FileSystem.use((fs) => fs.readLink(file).pipe(Effect.orElseSucceed(() => undefined)));

export const readText = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const link = yield* linkTarget(file);
    const stat = yield* info(file);

    if (stat === undefined && link === undefined) return undefined;

    if (link !== undefined || stat?.type !== 'File')
      return yield* Effect.fail(
        `Expected a regular file at ${file}. Move it aside or leave that setup option off.`,
      );

    return yield* fs.readFileString(file).pipe(Effect.mapError((error) => error.message));
  });

const JsonObject = Schema.Record(Schema.String, Schema.Json);

type JsonObject = typeof JsonObject.Type;

const decodeObject = Schema.decodeUnknownEffect(Schema.fromJsonString(JsonObject));

const asObject = (value: Schema.Json | undefined): JsonObject =>
  Option.getOrElse(Schema.decodeUnknownOption(JsonObject)(value), () => ({}));

const readObject = (dir: string, file: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const before = yield* readText(path.resolve(dir, file));

    const value: JsonObject =
      before === undefined
        ? {}
        : yield* decodeObject(before).pipe(
            Effect.mapError(
              () => `Invalid JSON object in ${file}. Repair it before rerunning setup.`,
            ),
          );

    return { before, value };
  });

const appendUnique = (old: Schema.Json | undefined, values: ReadonlyArray<Schema.Json>) => [
  ...new Map(
    [...(Array.isArray(old) ? old : []), ...values].map((entry) => [encode(entry), entry]),
  ).values(),
];

export const repoRoot = (dir: string) =>
  Effect.gen(function* () {
    const child = yield* ChildProcess.make('git', ['rev-parse', '--show-toplevel'], {
      cwd: dir,
      stderr: 'ignore',
    });

    const root = (yield* child.stdout.pipe(Stream.decodeText(), Stream.mkString)).trim();
    const code = yield* child.exitCode;

    if (code !== 0)
      return yield* Effect.fail(
        `Initialize a Git repository at ${dir} or pass its root with --dir.`,
      );

    return root;
  }).pipe(
    Effect.scoped,
    Effect.mapError((error) =>
      Predicate.isString(error)
        ? error
        : `Git and a repository directory are required at ${dir}: ${error.message}`,
    ),
  );

const nodeModulesIgnored = (dir: string) =>
  Effect.gen(function* () {
    const child = yield* ChildProcess.make(
      'git',
      ['check-ignore', '--no-index', '-q', 'node_modules/'],
      {
        cwd: dir,
        stdout: 'ignore',
        stderr: 'ignore',
      },
    );

    return (yield* child.exitCode) === 0;
  }).pipe(
    Effect.scoped,
    Effect.mapError((error) => error.message),
  );

export const discover = (dir: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const fs = yield* FileSystem.FileSystem;
    const pm = yield* detectPackageManager(dir);

    const files = Object.entries({
      'agent instructions': 'AGENTS.md',
      'Claude Code': CLAUDE_LINK,
      'Mode roles': ROLES,
      'workspace and issue providers': WORKSPACE,
      'worktree settings': WORKTREE,
      'package manifest': 'package.json',
    });

    const state = yield* Effect.forEach(files, ([target, file]) =>
      info(path.resolve(dir, file)).pipe(
        Effect.map((stat): SetupRow => ({
          phase: 'state',
          target,
          status: stat ? 'present' : 'absent',
          detail: file,
        })),
      ),
    );

    const manifest = yield* readObject(dir, 'package.json');
    const postinstall = asObject(manifest.value.scripts).postinstall;
    const references = (yield* maybe(fs.readDirectory(path.resolve(dir, REFERENCES)))) ?? [];

    const domains = yield* Effect.forEach(INSTALLABLE_DOMAINS, (spec) =>
      Effect.gen(function* () {
        const installed = yield* resolvePackageManifest(
          path.resolve(dir, 'package.json'),
          spec.packageName,
        );

        const store = stores[spec.id];
        const present = store === undefined ? undefined : yield* info(path.resolve(dir, store));

        return {
          phase: 'domain',
          target: spec.id,
          status: installed === undefined ? 'missing' : 'installed',
          detail: [
            setupDetails[spec.id] ?? spec.description,
            ...(store === undefined ? [] : [`${store}: ${present ? 'present' : 'absent'}.`]),
            ...((dependencies[spec.id]?.length ?? 0) === 0
              ? []
              : [`Includes ${dependencies[spec.id]?.join(', ')}.`]),
          ].join(' '),
        } satisfies SetupRow;
      }),
    );

    return {
      pm,
      rows: [
        { phase: 'state', target: 'repository', status: 'ok', detail: dir },
        { phase: 'state', target: 'package manager', status: 'detected', detail: pm },
        ...state,
        {
          phase: 'state',
          target: 'postinstall',
          status: Predicate.isString(postinstall) ? 'present' : 'absent',
          detail: Predicate.isString(postinstall) ? postinstall : '',
        },
        {
          phase: 'state',
          target: 'reference entries',
          status: references.length > 0 ? 'present' : 'absent',
          detail: references.filter((name) => !name.startsWith('.')).join(', '),
        },
        ...domains,
      ],
    };
  });

export const planSetup = (dir: string, selection: SetupChoices) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const steps: Array<Step> = [];

    const apply = (domain: DomainId, ...args: ReadonlyArray<string>) => {
      steps.push(Step.run({ domain, args }));
    };

    const verify = (domain: DomainId, ...args: ReadonlyArray<string>) => {
      steps.push(Step.run({ domain, args, verify: true }));
    };

    const writeJson = (file: string, before: string | undefined, value: JsonObject) => {
      const text = `${encodePretty(value)}\n`;

      if (text !== before) steps.push(Step.write({ file, before, text }));
    };

    const domains = INSTALLABLE_DOMAINS.filter((spec) => selection.domains.includes(spec.id));
    const { value: project } = yield* readObject(dir, 'package.json');
    const declared = { ...asObject(project.dependencies), ...asObject(project.devDependencies) };
    const packages = [CLI_PACKAGE, ...domains.map((spec) => spec.packageName)];

    const pending = packages.filter((name) => !(name in declared));

    if (pending.length > 0) {
      const invocation = buildInstallCommand(selection.pm, 'local', pending, dir);
      steps.push(
        Step.install({
          invocation: { ...invocation, args: [...invocation.args, '--ignore-scripts'] },
        }),
      );
    } else {
      const missing = yield* Effect.findFirst(packages, (name) =>
        resolvePackageManifest(path.resolve(dir, 'package.json'), name).pipe(
          Effect.map((installed) => installed === undefined),
        ),
      );

      if (Option.isSome(missing)) {
        steps.push(
          Step.install({
            invocation: { command: selection.pm, cwd: dir, args: ['install', '--ignore-scripts'] },
          }),
        );
      }
    }

    if (!(yield* nodeModulesIgnored(dir))) {
      const before = yield* readText(path.resolve(dir, '.gitignore'));
      const current = before ?? '';
      steps.push(
        Step.write({
          file: '.gitignore',
          before,
          text: `${current}${current === '' || current.endsWith('\n') ? '' : '\n'}/node_modules/\n`,
        }),
      );
    }

    if (selection.domains.includes('prompts')) {
      const file = '.agents/@montflow/prompts';

      if ((yield* info(path.resolve(dir, file))) === undefined) steps.push(Step.mkdir({ file }));
    }

    for (const { id } of domains) {
      if (['skills', 'prompts', 'profiles', 'references', 'mode'].includes(id)) apply(id, 'doctor');
    }

    if (selection.skillsSource !== undefined)
      apply('skills', 'sync', '--source', selection.skillsSource, '--target', dir);

    for (const [role, seats] of selection.roles)
      apply('mode', 'roles', 'set', role, ...seats.flatMap((seat) => ['--seat', seat]));

    if (selection.workspace !== undefined || selection.issue !== undefined) {
      const { before, value } = yield* readObject(dir, WORKSPACE);
      const next = { ...value };
      next.version ??= 1;

      if (selection.workspace !== undefined)
        next.workspace = { ...asObject(value.workspace), preset: selection.workspace };

      if (selection.issue !== undefined)
        next.issue = { ...asObject(value.issue), preset: selection.issue };
      writeJson(WORKSPACE, before, next);
    }

    if (selection.reference !== undefined) {
      apply(
        'references',
        'add',
        selection.reference,
        ...(selection.referenceRef === undefined ? [] : ['--ref', selection.referenceRef]),
        ...(selection.referencePurpose === undefined
          ? []
          : ['--purpose', selection.referencePurpose]),
      );
    }

    if (selection.syncReferences) apply('references', 'sync', '--all');

    if (selection.domains.includes('worktree')) {
      if (selection.worktreeCopy.length + selection.worktreeBootstrap.length > 0) {
        const { before, value } = yield* readObject(dir, WORKTREE);
        const next = { ...value };

        if (selection.worktreeCopy.length > 0)
          next.copy = appendUnique(value.copy, selection.worktreeCopy);

        if (selection.worktreeBootstrap.length > 0)
          next.setup = appendUnique(value.setup, selection.worktreeBootstrap);
        writeJson(WORKTREE, before, next);
      }

      const postinstall = asObject(project.scripts).postinstall;

      if (postinstall !== undefined && !Predicate.isString(postinstall)) {
        return yield* Effect.fail('Expected a string at package.json scripts.postinstall.');
      }

      const command = 'mf worktree snatch';

      // Keep the same wiring predicate as worktree verify, including old Bun-based hooks.
      if (!/(^|[\s;&|])mf worktree snatch(\s|$)/.test(postinstall ?? '')) {
        const hook = postinstall?.trim() ? `${postinstall.trim()} && ${command}` : command;
        steps.push(
          Step.run({
            domain: 'worktree',
            args: ['doctor', '--local-bin'],
            description: `mf worktree doctor --local-bin sets package.json scripts.postinstall to ${encode(hook)}`,
          }),
        );
      }
    }

    if (selection.claudeSkills) {
      const file = path.resolve(dir, CLAUDE_LINK);
      const target = yield* linkTarget(file);

      if (target === undefined && (yield* info(file)) === undefined)
        steps.push(Step.link({ file: CLAUDE_LINK, to: SKILLS_TARGET }));
      else if (target !== SKILLS_TARGET)
        return yield* Effect.fail(
          `${CLAUDE_LINK} already exists. Merge its skills into .agents/skills and move the old entry aside, or omit --claude-skills.`,
        );
    }

    if (selection.agentsMd) {
      const before = yield* readText(path.resolve(dir, 'AGENTS.md'));

      if (!before?.includes('<!-- montflow setup -->')) {
        const text = `<!-- montflow setup -->\n## Montflow\n\nRun \`npm exec -- mf <domain> <command>\` or \`bun run mf <domain> <command>\` for the installed Montflow tools.\nRun \`mf setup --list --json\` with the same launcher to discover setup options.\n<!-- /montflow setup -->\n`;
        steps.push(
          Step.write({
            file: 'AGENTS.md',
            before,
            text: `${before === undefined || before === '' ? '' : `${before}${before.endsWith('\n') ? '\n' : '\n\n'}`}${text}`,
          }),
        );
      }
    }

    for (const { id } of domains) {
      if (['skills', 'prompts', 'profiles', 'references', 'mode'].includes(id))
        verify(id, 'doctor', '--check');
      const flags = id === 'references' && selection.syncReferences ? ['--clones'] : [];
      verify(id, 'verify', ...flags);
    }

    if (selection.skillsSource !== undefined)
      verify('skills', 'sync', '--source', selection.skillsSource, '--target', dir, '--check');

    return steps;
  });
