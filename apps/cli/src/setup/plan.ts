import { Data, Effect, FileSystem, Option, Path, Predicate, Schema, Stream } from 'effect';
import { ChildProcess } from 'effect/process';
import type { Mutable } from 'effect/Types';
import {
  CONFIG_FILE,
  Config,
  LOCK_FILE,
  type RepoWorkspace,
  SCHEMA_REF,
  type SkillsConfig,
  type WorktreeConfig,
  readConfig,
} from '../config/index.js';
import { resolvePackageManifest } from '../loader/lazy-load.ts';
import {
  buildInstallCommand,
  detectPackageManager,
  type CommandInvocation,
  type PackageManager,
} from '../packages/engines.ts';
import { INSTALLABLE_DOMAINS, type DomainId } from '../registry/domains.ts';
import { FLAKE_MF, Rule, invocationOf, reconcile, ruleBlock, ruleLine } from './agents.ts';
import { dependencies, type SetupChoices } from './options.ts';

const REFERENCES = '.agents/@montflow/references';

const CLAUDE_LINK = '.claude/skills';

const SKILLS_TARGET = '../.agents/skills';

const CLI_PACKAGE = '@montflow/cli';

const stores: Partial<Record<DomainId, string>> = {
  skills: '.agents/skills',
  profiles: '.agents/@montflow/profiles',
  prompts: '.agents/@montflow/prompts',
  principles: '.agents/@montflow/principles',
  playbooks: '.agents/@montflow/playbooks',
  references: REFERENCES,
  wiki: 'wiki',
  traits: '.agents/traits',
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
  traits: 'Install trait skills and the required coding pack. The Effect pack is optional.',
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
    readonly description?: string | undefined;
  };
  write: {
    readonly file: string;
    readonly before?: string | undefined;
    readonly text: string;
    readonly description?: string | undefined;
  };
  mkdir: { readonly file: string };
  link: { readonly file: string; readonly to: string };
  warn: { readonly target: string; readonly detail: string };
}>;

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const encodeUnknown = Schema.encodeUnknownSync(Schema.fromJsonString(Schema.Json));

const encodeConfig = Schema.encodeSync(Schema.fromJsonString(Config, { space: 2 }));

export const Step = Data.taggedEnum<Step>();

const detailOf = Step.$match({
  install: ({ invocation }) => [invocation.command, ...invocation.args].join(' '),
  run: ({ description, domain, args }) =>
    description ??
    ['mf', domain, ...args.map((arg) => (/\s/.test(arg) ? encode(arg) : arg))].join(' '),
  write: ({ description, file, text }) =>
    description ?? (file === '.gitignore' ? 'Ignore /node_modules/' : text.trim()),
  mkdir: ({ file }) => `Create ${file}`,
  link: ({ file, to }) => `${file} -> ${to}`,
  warn: ({ detail }) => detail,
});

const targetOf = Step.$match({
  run: ({ domain }) => domain,
  install: () => 'packages',
  link: ({ file }) => file,
  mkdir: ({ file }) => file,
  write: ({ file }) => file,
  warn: ({ target }) => target,
});

/** A warning step reads `warning` whatever the run's status; it never fails. */
export const stepRow = (step: Step, status: string): SetupRow => ({
  phase: Step.$is('warn')(step)
    ? 'state'
    : Step.$is('run')(step) && step.verify
      ? 'verify'
      : 'apply',
  target: targetOf(step),
  status: Step.$is('warn')(step) ? 'warning' : status,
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

const declaredOf = (project: JsonObject) => ({
  ...asObject(project.dependencies),
  ...asObject(project.devDependencies),
});

/** AGENTS.md, or the repo file it links to, relative to `dir`. */
const agentsFile = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.resolve(dir, 'AGENTS.md');

    if ((yield* linkTarget(file)) === undefined) return 'AGENTS.md';

    const real = yield* fs
      .realPath(file)
      .pipe(
        Effect.mapError(() => 'AGENTS.md is a broken symlink. Repair it before rerunning setup.'),
      );

    const relative = path.relative(dir, real);

    if (relative.startsWith('..') || path.isAbsolute(relative))
      return yield* Effect.fail(
        `AGENTS.md links outside the repository (${real}). Replace it with a repository file.`,
      );

    return relative;
  });

/** The repo's flake.nix and AGENTS.md, and where AGENTS.md stands against the CLI rule. */
const readRule = (dir: string, pm: PackageManager) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const flake = yield* readText(path.resolve(dir, 'flake.nix'));
    const file = yield* agentsFile(dir);
    const agents = yield* readText(path.resolve(dir, file));
    const invocation = invocationOf(flake, pm);
    const rule = reconcile(agents, ruleBlock(invocation));

    if (Rule.$is('unclosed')(rule)) return yield* Effect.fail(rule.reason);

    return { flake, file, agents, invocation, rule };
  });

/** The `--check` record for the CLI rule, and the setup command that writes it. */
export const checkRule = (dir: string, pm: PackageManager) =>
  Effect.gen(function* () {
    const { file, invocation, rule } = yield* readRule(dir, pm);
    const { value: project } = yield* readObject(dir, 'package.json');
    const declared = declaredOf(project);

    const domains = INSTALLABLE_DOMAINS.filter((spec) => spec.packageName in declared).map(
      (spec) => spec.id,
    );

    const row: SetupRow = {
      phase: 'verify',
      target: file,
      status: Rule.$is('current')(rule) ? 'ok' : rule._tag,
      detail: ruleLine(invocation),
    };

    return {
      row,
      fix:
        domains.length === 0
          ? 'mf setup --list --json'
          : `mf setup --apply --domains ${domains.join(',')} --pm ${pm}`,
    };
  });

const appendUnique = <A>(old: ReadonlyArray<A> | undefined, values: ReadonlyArray<A>) => [
  ...new Map([...(old ?? []), ...values].map((entry) => [encodeUnknown(entry), entry])).values(),
];

/** The flake.nix warning: no mf command, so `mf` may resolve to a global install. */
const flakeWarning = (pm: PackageManager) =>
  [
    'flake.nix exposes no mf command, so mf can run a global install instead of the version package.json pins.',
    'Add this to the flake and put mf in the dev shell packages:',
    '',
    '  mf = pkgs.writeShellScriptBin "mf" \'\'',
    '    repo_root="$(git rev-parse --show-toplevel)" || exit 1',
    '    if [ ! -x "$repo_root/node_modules/.bin/mf" ]; then',
    `      echo "mf is not installed in $repo_root. Run: ${pm} install" >&2`,
    '      exit 1',
    '    fi',
    '    exec "$repo_root/node_modules/.bin/mf" "$@"',
    "  '';",
  ].join('\n');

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
      'montflow config': CONFIG_FILE,
      'montflow lock': LOCK_FILE,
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

/**
 * The repo's config with the selection's settings applied. Keys the selection
 * does not set are kept as they are.
 */
const configWith = (current: Config, selection: SetupChoices): Config => {
  const next: Mutable<Config> = { ...current };

  if (selection.skillsInclude !== undefined || selection.skillsExclude !== undefined) {
    const skills: Mutable<SkillsConfig> = { ...current.skills };

    if (selection.skillsInclude !== undefined) skills.include = selection.skillsInclude;

    if (selection.skillsExclude !== undefined) skills.exclude = selection.skillsExclude;
    next.skills = skills;
  }

  if (selection.traitsPacks !== undefined) {
    next.traits = {
      ...current.traits,
      pack: { ...current.traits?.pack, coding: true, effect: selection.traitsPacks === 'effect' },
    };
  }

  if (selection.workspace !== undefined || selection.issue !== undefined) {
    const workspace: Mutable<RepoWorkspace> = { ...current.mode?.workspace };

    if (selection.workspace !== undefined)
      workspace.workspace = { ...workspace.workspace, preset: selection.workspace };

    if (selection.issue !== undefined)
      workspace.issue = { ...workspace.issue, preset: selection.issue };
    next.mode = { ...current.mode, workspace };
  }

  if (selection.worktreeCopy.length + selection.worktreeBootstrap.length > 0) {
    const worktree: Mutable<WorktreeConfig> = { ...current.worktree };

    if (selection.worktreeCopy.length > 0)
      worktree.copy = appendUnique(worktree.copy, selection.worktreeCopy);

    if (selection.worktreeBootstrap.length > 0)
      worktree.setup = appendUnique(worktree.setup, selection.worktreeBootstrap);
    next.worktree = worktree;
  }

  return next;
};

export const planSetup = (dir: string, selection: SetupChoices, version: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const steps: Array<Step> = [];

    const apply = (domain: DomainId, ...args: ReadonlyArray<string>) => {
      steps.push(Step.run({ domain, args }));
    };

    const verify = (domain: DomainId, ...args: ReadonlyArray<string>) => {
      steps.push(Step.run({ domain, args, verify: true }));
    };

    const { flake, file: agentsPath, agents, rule } = yield* readRule(dir, selection.pm);

    if (flake !== undefined && !FLAKE_MF.test(flake))
      steps.push(Step.warn({ target: 'flake.nix', detail: flakeWarning(selection.pm) }));

    const domains = INSTALLABLE_DOMAINS.filter((spec) => selection.domains.includes(spec.id));
    const { value: project } = yield* readObject(dir, 'package.json');
    const declared = declaredOf(project);
    const packages = [CLI_PACKAGE, ...domains.map((spec) => spec.packageName)];
    const pinCli = !(CLI_PACKAGE in declared);
    const pending = domains.map((spec) => spec.packageName).filter((name) => !(name in declared));

    if (pinCli) {
      const [add, dev] = selection.pm === 'bun' ? ['add', '-d'] : ['install', '-D'];
      steps.push(
        Step.install({
          invocation: {
            command: selection.pm,
            cwd: dir,
            args: [add, dev, `${CLI_PACKAGE}@${version}`, '--ignore-scripts'],
          },
        }),
      );
    }

    if (pending.length > 0) {
      const invocation = buildInstallCommand(selection.pm, 'local', pending, dir);
      steps.push(
        Step.install({
          invocation: { ...invocation, args: [...invocation.args, '--ignore-scripts'] },
        }),
      );
    }

    if (!pinCli && pending.length === 0) {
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

    const config = yield* readConfig(dir).pipe(Effect.mapError((error) => error.message));

    if (
      selection.domains.includes('traits') &&
      selection.traitsPacks === undefined &&
      config.traits?.pack?.effect === undefined
    )
      return yield* Effect.fail('Choose --traits-packs effect or --traits-packs none.');

    const configBefore = yield* readText(path.resolve(dir, CONFIG_FILE));
    const configText = `${encodeConfig({ ...configWith(config, selection), $schema: SCHEMA_REF })}\n`;

    // Before the doctors, which read the skills selection from it.
    if (configText !== configBefore)
      steps.push(Step.write({ file: CONFIG_FILE, before: configBefore, text: configText }));

    if (selection.domains.includes('prompts')) {
      const file = '.agents/@montflow/prompts';

      if ((yield* info(path.resolve(dir, file))) === undefined) steps.push(Step.mkdir({ file }));
    }

    const doctors = domains.filter(({ id }) =>
      ['skills', 'prompts', 'profiles', 'references', 'mode', 'traits'].includes(id),
    );

    for (const [index, { id }] of doctors.entries()) {
      steps.push(
        Step.run({
          domain: id,
          args: ['doctor'],
          description: index === 0 ? `mf ${id} doctor (writes ${LOCK_FILE})` : undefined,
        }),
      );
    }

    if (selection.skillsSource !== undefined)
      apply('skills', 'sync', '--source', selection.skillsSource, '--target', dir);

    for (const [role, seats] of selection.roles)
      apply('mode', 'roles', 'set', role, ...seats.flatMap((seat) => ['--seat', seat]));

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

    if (!Rule.$is('current')(rule)) {
      steps.push(
        Step.write({
          file: agentsPath,
          before: agents,
          text: rule.text,
          description: Rule.$is('missing')(rule)
            ? 'Add the Montflow CLI rule'
            : 'Update the Montflow CLI rule',
        }),
      );
    }

    for (const domain of domains) {
      const { id } = domain;

      if (doctors.includes(domain)) verify(id, 'doctor', '--check');
      const flags = id === 'references' && selection.syncReferences ? ['--clones'] : [];
      verify(id, 'verify', ...flags);
    }

    if (selection.skillsSource !== undefined)
      verify('skills', 'sync', '--source', selection.skillsSource, '--target', dir, '--check');

    return steps;
  });
