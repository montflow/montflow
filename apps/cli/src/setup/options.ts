import { Effect, Option, Path, Schema } from 'effect';
import { Flag } from 'effect/cli';
import { optionalBoolean, optionalString } from '@montflow/version/cli';
import { Selector } from '../config/index.js';
import { type PackageManager, resolveTargets } from '../packages/engines.ts';
import type { DomainId } from '../registry/domains.ts';

const repeat = (name: string, description: string) =>
  Flag.String(name).pipe(Flag.withDescription(description), Flag.between(0, 64));

export const choices = {
  domains: optionalString(
    'domains',
    'Comma-separated domains or all. Required for noninteractive setup.',
  ),
  pm: optionalString('pm', 'Package manager: bun or npm. Defaults to auto-detection.'),
  claudeSkills: optionalBoolean(
    'claude-skills',
    'Link .claude/skills to .agents/skills. Requires skills.',
  ),
  agentsMd: optionalBoolean('agents-md', 'Add Montflow instructions to AGENTS.md.'),
  skillsSource: optionalString(
    'skills-source',
    'Also sync standalone skills from a local Montflow checkout.',
  ),
  skillsInclude: optionalString(
    'skills-include',
    'Comma-separated standalone skills to install: names, globs, or group:<name>. Writes skills.include in config.json.',
  ),
  skillsExclude: optionalString(
    'skills-exclude',
    'Comma-separated standalone skills to leave out: names, globs, or group:<name>. Writes skills.exclude in config.json.',
  ),
  traitsPacks: optionalString(
    'traits-packs',
    'Optional trait packs to install: effect or none. The coding pack is always installed.',
  ),
  role: repeat(
    'role',
    'Set a Mode role: role=harness:model[:effort]. Separate panel seats with | and fallbacks with commas.',
  ),
  workspace: optionalString(
    'workspace',
    'Mode workspace provider: herdr-app (hc) or herdr-tui (herdr).',
  ),
  issue: optionalString('issue', 'Mode issue provider: github (gh) or linear (linear).'),
  reference: optionalString('reference', 'HTTPS repository URL to register and materialize.'),
  referenceRef: optionalString(
    'reference-ref',
    'Commit, tag, or branch to pin. Defaults to the current HEAD for a new entry.',
  ),
  referencePurpose: optionalString(
    'reference-purpose',
    'Required with --reference. One sentence ending in a period.',
  ),
  syncReferences: optionalBoolean(
    'sync-references',
    'Materialize or repair every registered reference clone.',
  ),
  worktreeCopy: repeat(
    'worktree-copy',
    'Git-ignored repo-relative path or glob to copy into worktrees.',
  ),
  worktreeBootstrap: repeat(
    'worktree-bootstrap',
    'Bootstrap command as a JSON argv array, e.g. ["bun","install"].',
  ),
};

export interface SetupChoices {
  readonly domains: ReadonlyArray<DomainId>;
  readonly pm: PackageManager;
  readonly claudeSkills: boolean;
  readonly agentsMd: boolean;
  readonly skillsSource?: string | undefined;
  readonly skillsInclude?: ReadonlyArray<string> | undefined;
  readonly skillsExclude?: ReadonlyArray<string> | undefined;
  readonly traitsPacks?: 'effect' | 'none' | undefined;
  readonly roles: ReadonlyArray<readonly [string, ReadonlyArray<string>]>;
  readonly workspace?: string | undefined;
  readonly issue?: string | undefined;
  readonly reference?: string | undefined;
  readonly referenceRef?: string | undefined;
  readonly referencePurpose?: string | undefined;
  readonly syncReferences: boolean;
  readonly worktreeCopy: ReadonlyArray<string>;
  readonly worktreeBootstrap: ReadonlyArray<readonly [string, ...Array<string>]>;
}

export const dependencies: Partial<Record<DomainId, ReadonlyArray<DomainId>>> = {
  references: ['skills'],
  mode: ['skills', 'profiles', 'principles', 'playbooks'],
  principles: ['mode'],
  playbooks: ['mode'],
};

const addDependencies = (ids: ReadonlyArray<DomainId>): ReadonlyArray<DomainId> => {
  const selected = new Set(ids);

  for (const id of selected) {
    for (const dependency of dependencies[id] ?? []) selected.add(dependency);
  }

  return [...selected];
};

const argv = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.NonEmptyArray(Schema.NonEmptyString)),
);

const isSelector = Schema.is(Selector);

/** A comma-separated selector list, or why one entry is not a selector. */
const selectors = (flag: string, value: string | undefined) =>
  Effect.gen(function* () {
    if (value === undefined) return undefined;

    const list = value
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => entry !== '');

    const bad = list.find((entry) => !isSelector(entry));

    if (bad !== undefined)
      return yield* Effect.fail(
        `--${flag} expects skill names, globs, or group:<name>, not '${bad}'.`,
      );

    return list;
  });

export const parseChoices = (
  input: {
    readonly domains: string;
    readonly pm: PackageManager;
    readonly claudeSkills?: boolean;
    readonly agentsMd?: boolean;
    readonly skillsSource?: string | undefined;
    readonly skillsInclude?: string | undefined;
    readonly skillsExclude?: string | undefined;
    readonly traitsPacks?: string | undefined;
    readonly role?: ReadonlyArray<string>;
    readonly workspace?: string | undefined;
    readonly issue?: string | undefined;
    readonly reference?: string | undefined;
    readonly referenceRef?: string | undefined;
    readonly referencePurpose?: string | undefined;
    readonly syncReferences?: boolean;
    readonly worktreeCopy?: ReadonlyArray<string>;
    readonly worktreeBootstrap?: ReadonlyArray<string>;
  },
  dir: string,
) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const specs = yield* resolveTargets([input.domains]);
    const domains = addDependencies(specs.map((spec) => spec.id));

    const needs = (domain: DomainId, used: string | boolean | number | undefined) =>
      !domains.includes(domain) && Boolean(used);

    if (
      needs(
        'skills',
        input.claudeSkills || input.skillsSource || input.skillsInclude || input.skillsExclude,
      )
    )
      return yield* Effect.fail(
        '--claude-skills, --skills-source, --skills-include, and --skills-exclude require the skills domain.',
      );

    const skillsInclude = yield* selectors('skills-include', input.skillsInclude);
    const skillsExclude = yield* selectors('skills-exclude', input.skillsExclude);
    const traitsPacks = input.traitsPacks;

    if (traitsPacks !== undefined && !domains.includes('traits'))
      return yield* Effect.fail('--traits-packs requires the traits domain.');

    if (traitsPacks !== undefined && traitsPacks !== 'effect' && traitsPacks !== 'none')
      return yield* Effect.fail('--traits-packs expects effect or none.');

    if (needs('mode', input.role?.length || input.workspace || input.issue))
      return yield* Effect.fail('--role, --workspace, and --issue require the mode domain.');

    if (needs('references', input.reference || input.syncReferences))
      return yield* Effect.fail('--reference and --sync-references require the references domain.');

    if (needs('worktree', input.worktreeCopy?.length || input.worktreeBootstrap?.length))
      return yield* Effect.fail('Worktree copy and bootstrap options require the worktree domain.');

    if (
      input.reference === undefined &&
      (input.referenceRef !== undefined || input.referencePurpose !== undefined)
    )
      return yield* Effect.fail('--reference-ref and --reference-purpose require --reference.');

    for (const [name, value, valid] of [
      ['workspace', input.workspace, ['herdr-app', 'herdr-tui']],
      ['issue', input.issue, ['github', 'linear']],
    ] as const) {
      if (value !== undefined && !valid.some((choice) => choice === value))
        return yield* Effect.fail(`--${name} expects ${valid.join(' or ')}.`);
    }

    if (input.reference !== undefined) {
      if (!input.referencePurpose?.trim())
        return yield* Effect.fail('--reference-purpose is required with --reference.');
      const url = URL.parse(input.reference);

      if (url?.protocol !== 'https:' || url.username !== '' || url.password !== '')
        return yield* Effect.fail(
          '--reference expects an HTTPS repository URL without credentials.',
        );
    }

    const roles: Array<readonly [string, ReadonlyArray<string>]> = [];

    for (const setting of input.role ?? []) {
      const [name, raw, extra] = setting.split('=');
      const seats = raw?.split('|');

      if (!name || !seats?.every((seat) => seat.includes(':')) || extra !== undefined)
        return yield* Effect.fail('--role expects role=harness:model[:effort].');
      roles.push([name, seats]);
    }

    const worktreeCopy = input.worktreeCopy ?? [];

    if (
      worktreeCopy.some(
        (value) =>
          value.trim() === '' ||
          /^[\\/]|^[A-Za-z]:/.test(value) ||
          /(^|[\\/])(\.\.|\.git)([\\/]|$)/.test(value),
      )
    )
      return yield* Effect.fail(
        '--worktree-copy expects a repository-relative path or glob outside .git.',
      );

    const worktreeBootstrap: Array<readonly [string, ...Array<string>]> = [];

    for (const value of input.worktreeBootstrap ?? []) {
      const command = argv(value);

      if (Option.isNone(command))
        return yield* Effect.fail(
          '--worktree-bootstrap expects a nonempty JSON array of arguments.',
        );
      worktreeBootstrap.push(command.value);
    }

    const result: SetupChoices = {
      ...input,
      domains,
      claudeSkills: input.claudeSkills ?? false,
      agentsMd: input.agentsMd ?? false,
      skillsSource:
        input.skillsSource === undefined ? undefined : path.resolve(dir, input.skillsSource),
      skillsInclude,
      skillsExclude,
      traitsPacks,
      roles,
      syncReferences: input.syncReferences ?? false,
      worktreeCopy,
      worktreeBootstrap,
    };

    return result;
  });
