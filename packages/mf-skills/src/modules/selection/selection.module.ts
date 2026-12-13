import { type SkillsConfig, matchesGlob } from '@montflow/cli';
import * as Skill from '../skill/index.js';

/**
 * Which standalone skills a repo's `config.json → skills` selects. A domain
 * package's own skills are never selectable: they come and go with that
 * package.
 */

/** What a selector sees of one skill. */
export interface Candidate {
  readonly name: string;
  readonly groups: ReadonlyArray<string>;
}

/** Whether a skill is installed, and if not, which key ruled it out. */
export type Verdict = 'selected' | 'not-included' | 'excluded';

const GROUP_PREFIX = 'group:';

/** The reason sync and doctor print for a skill the config rules out. */
export const DESELECTED_REASON = {
  'not-included': 'not selected by skills.include',
  excluded: 'excluded by skills.exclude',
} satisfies Record<Exclude<Verdict, 'selected'>, string>;

/**
 * One skill as a selector sees it: its name and its `groups:` frontmatter.
 * @param name - the skill's directory name
 * @param markdown - its SKILL.md, or undefined when it has none
 * @returns the candidate; a missing or malformed SKILL.md has no groups
 */
export const candidateOf = (name: string, markdown: string | undefined): Candidate => ({
  name,
  groups: Skill.fieldStrings(Skill.parseSkillFile(markdown ?? '')?.fields ?? {}, 'groups'),
});

/** True when a selector (a name, a `*`/`?` glob, or `group:<name>`) matches the skill. */
export const matches = (selector: string, skill: Candidate): boolean =>
  selector.startsWith(GROUP_PREFIX)
    ? skill.groups.includes(selector.slice(GROUP_PREFIX.length))
    : matchesGlob(selector, skill.name);

/**
 * Apply `include` (absent means every skill), then `exclude`. A skill both
 * lists match is excluded.
 * @param config - the repo's `skills` config
 * @param skill - the skill to judge
 * @returns `selected`, or the key that ruled it out
 */
export const verdictOf = (config: SkillsConfig, skill: Candidate): Verdict => {
  if ((config.exclude ?? []).some((selector) => matches(selector, skill))) return 'excluded';

  return config.include === undefined || config.include.some((selector) => matches(selector, skill))
    ? 'selected'
    : 'not-included';
};

/** True when the repo owns the skill (`skills.eject`): montflow never writes or deletes it. */
export const isEjected = (config: SkillsConfig, name: string): boolean =>
  (config.eject ?? []).includes(name);

/**
 * One warning per `include` or `exclude` selector that matches none of the
 * standalone skills, so a typo does not silently select nothing.
 * @param config - the repo's `skills` config
 * @param skills - every standalone skill the source offers
 * @returns the warning lines, `include` first
 */
export const unmatchedSelectors = (
  config: SkillsConfig,
  skills: ReadonlyArray<Candidate>,
): ReadonlyArray<string> =>
  (['include', 'exclude'] as const).flatMap((key) =>
    (config[key] ?? [])
      .filter((selector) => !skills.some((skill) => matches(selector, skill)))
      .map((selector) => `skills.${key} selector "${selector}" matches no standalone skill`),
  );
