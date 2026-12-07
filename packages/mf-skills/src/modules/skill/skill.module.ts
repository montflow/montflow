import { Effect, Schema } from 'effect';

/**
 * Directory-safe identifier. Matches the skill directory name under
 * `.agents/skills/`.
 * Scoped: use as `Skill.Id`. Scalar brand, not a Class (Class models structs).
 */
export const Id = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(64),
  Schema.isPattern(/^[a-z0-9][a-z0-9-]*$/),
).pipe(Schema.brand('SkillId'));

/** Branded skill identifier. */
export type Id = typeof Id.Type;

/** Slug pattern: lowercase alphanumeric groups joined by single hyphens. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * A single workspace skill. One skill equals one `SKILL.md` file;
 * consumers reference skills by `id` (directory) or `name` (frontmatter).
 *
 * `body` holds the markdown instructions after the frontmatter — the text
 * a consumer loads into agent context.
 */
export class Skill extends Schema.Class<Skill>('Skill')({
  id: Id,
  name: Schema.String,
  description: Schema.String,
  /**
   * Frontmatter `id`: 16 lowercase hex chars, immutable once set. Distinct
   * from {@link Skill.id}, which is the directory slug (`name` matches it).
   */
  skillId: Schema.optional(Schema.String),
  author: Schema.optional(Schema.String),
  version: Schema.optional(Schema.String),
  license: Schema.optional(Schema.String),
  groups: Schema.Array(Schema.String),
  dependencies: Schema.Array(Schema.String),
  /**
   * Frontmatter `metadata.diverged: true`: the skill intentionally departs
   * from the montflow standard, so the verifier exempts it from the full
   * standard and authoring flows leave it alone.
   */
  diverged: Schema.optional(Schema.Boolean),
  body: Schema.String,
}) {}

/**
 * Decode untrusted input (SKILL.md frontmatter, RPC payloads) into a `Skill`.
 */
export const decodeUnknown = Schema.decodeUnknownEffect(Skill);

/**
 * Encode a `Skill` for persistence (`SKILL.md` frontmatter).
 */
export const encode = Schema.encodeSync(Skill);

/**
 * True when `name` is a valid skill slug (lowercase, hyphen-separated).
 * @param name - candidate slug
 * @returns true for valid slugs
 */
export const isValidName = (name: string): boolean => SLUG_PATTERN.test(name);

/**
 * Lowercases and converts any run of non-alphanumeric characters into a
 * single hyphen, trimming leading/trailing hyphens.
 * @param name - raw display name
 * @returns slugified name
 */
export const slugify = (name: string): string =>
  name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** Skills an agentic creation run needs injected to author well. */
export const GENERATION_REQUIREMENTS: ReadonlyArray<string> = ['mf-skills-create'];

/** Skills an agentic modification run needs injected to edit well. */
export const MODIFICATION_REQUIREMENTS: ReadonlyArray<string> = ['mf-skills-modify'];

/** Skills an agentic format-transform run needs injected to fix well. */
export const TRANSFORM_REQUIREMENTS: ReadonlyArray<string> = [
  'mf-skills-create',
  'mf-skills-modify',
];

/** Default frontmatter author when a flow cannot infer one. */
export const DEFAULT_AUTHOR = 'montflow';

/** Default frontmatter version for a newly authored skill. */
export const DEFAULT_VERSION = '1.0.0';

/** Default frontmatter license for a newly authored skill. */
export const DEFAULT_LICENSE = 'MIT';

/**
 * Generate an immutable 16-lowercase-hex frontmatter `id`. Random, not
 * derived from the name, so it stays stable across renames.
 * @returns a fresh 16-hex skill id
 */
export const generateSkillId = (): string => {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);

  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
};

/** One frontmatter value: a scalar `key: value` line or a `- item` list. */
export type FieldValue = string | Array<string>;

/** Parsed frontmatter fields plus the markdown body after the block. */
export interface ParsedSkillFile {
  readonly fields: Record<string, FieldValue>;
  readonly body: string;
}

/**
 * Read one scalar field. Lists and missing keys read as undefined so the
 * caller falls back (directory name, empty string).
 * @param fields - parsed frontmatter fields
 * @param key - field name
 * @returns the scalar value, if present
 */
export const fieldString = (
  fields: Record<string, FieldValue>,
  key: string,
): string | undefined => {
  const value = fields[key];

  if (value === undefined || Array.isArray(value)) return undefined;

  return value;
};

/**
 * Read one list field. Scalars and missing keys read as empty.
 * @param fields - parsed frontmatter fields
 * @param key - field name
 * @returns non-blank items
 */
export const fieldStrings = (
  fields: Record<string, FieldValue>,
  key: string,
): ReadonlyArray<string> => {
  const value = fields[key];

  if (!Array.isArray(value)) return [];

  return value.filter((item) => item.trim() !== '');
};

/**
 * Parse the frontmatter subset the stores write: scalar `key: value` lines
 * plus blank-value keys followed by `  - item` list lines. `#` comment
 * lines skip. Returns null when no `---` block opens the file.
 * @param markdown - raw SKILL.md contents
 * @returns frontmatter fields plus body, or null
 */
export const parseSkillFile = (markdown: string): ParsedSkillFile | null => {
  const lines = markdown.split(/\r?\n/);

  if ((lines[0] ?? '').trim() !== '---') return null;
  let endIndex = -1;

  for (let index = 1; index < lines.length; index++) {
    if ((lines[index] ?? '').trim() === '---') {
      endIndex = index;
      break;
    }
  }

  if (endIndex === -1) return null;
  const fields: Record<string, FieldValue> = {};
  const fmLines = lines.slice(1, endIndex);
  let index = 0;

  while (index < fmLines.length) {
    const trimmed = (fmLines[index] ?? '').trim();
    index++;

    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const match = /^([\w-]+):\s*(.*)$/.exec(trimmed);

    if (match === null) continue;
    const key = match[1] ?? '';
    const rawValue = (match[2] ?? '').trim();

    if (rawValue === '') {
      const items: Array<string> = [];

      while (index < fmLines.length) {
        const listMatch = /^[ \t]+-\s+(.+)$/.exec(fmLines[index] ?? '');

        if (listMatch === null) break;
        items.push((listMatch[1] ?? '').trim());
        index++;
      }

      fields[key] = items;
    } else {
      fields[key] = rawValue;
    }
  }

  return {
    fields,
    body: lines
      .slice(endIndex + 1)
      .join('\n')
      .trim(),
  };
};

/** Frontmatter lines between the opening and closing `---`, or undefined. */
const frontmatterLines = (markdown: string): ReadonlyArray<string> | undefined => {
  const lines = markdown.split(/\r?\n/);

  if ((lines[0] ?? '').trim() !== '---') return undefined;
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---');

  return end === -1 ? undefined : lines.slice(1, end);
};

/** Normalise a YAML scalar: strip one layer of quotes and surrounding space. */
const scalar = (value: string): string =>
  value
    .trim()
    .replace(/^['"]|['"]$/g, '')
    .trim()
    .toLowerCase();

/** True when a scalar reads as YAML `true` regardless of spelling. */
const isTrue = (value: string): boolean => scalar(value) === 'true';

/** Indentation width of a frontmatter line. */
const indentOf = (line: string): number => line.length - line.trimStart().length;

/** A key's value inside a YAML flow mapping body, if present. */
const flowValue = (body: string, key: string): string | undefined => {
  for (const part of body.replace(/^\{|\}$/g, '').split(',')) {
    const match = /^\s*([\w-]+)\s*:\s*(.*?)\s*$/.exec(part);

    if (match !== null && (match[1] ?? '').toLowerCase() === key) return match[2] ?? '';
  }

  return undefined;
};

/**
 * True when a `SKILL.md` frontmatter carries `metadata.<flag>: true`.
 *
 * The nested `metadata` mapping is read directly: `parseSkillFile`
 * flattens indented keys, so a sibling top-level `<flag>` must not be
 * mistaken for the nested one. Block mappings, flow mappings, and quoted or
 * whitespace-padded scalars all count.
 * @param markdown - raw SKILL.md contents
 * @param flag - the nested `metadata` key to look for
 * @returns true when the nested flag reads as true
 */
export const hasMetadataFlag = (markdown: string, flag: string): boolean => {
  const lines = frontmatterLines(markdown);

  if (lines === undefined) return false;

  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? '';
    const topLevel = /^([\w-]+):(.*)$/.exec(line);

    if (topLevel === null || (topLevel[1] ?? '').toLowerCase() !== 'metadata') continue;

    const value = (topLevel[2] ?? '').trim();

    if (value.startsWith('{')) {
      const nested = flowValue(value, flag);

      if (nested !== undefined && isTrue(nested)) return true;
      continue;
    }

    if (value !== '') continue;

    // Block mapping: only the first child indentation is `metadata`'s own
    // level, so a deeper `<flag>` belongs to some nested mapping.
    let childIndent: number | undefined;

    for (let child = index + 1; child < lines.length; child++) {
      const nestedLine = lines[child] ?? '';
      const trimmed = nestedLine.trim();

      if (trimmed === '' || trimmed.startsWith('#')) continue;

      if (indentOf(nestedLine) === 0) break;
      childIndent ??= indentOf(nestedLine);

      if (indentOf(nestedLine) !== childIndent) continue;
      const nested = /^([\w-]+):(.*)$/.exec(trimmed);

      if (nested !== null && (nested[1] ?? '').toLowerCase() === flag) {
        if (isTrue(nested[2] ?? '')) return true;
      }
    }
  }

  return false;
};

/**
 * Decode one `SKILL.md` file into a `Skill`. The directory name is the
 * `id`; frontmatter `name` falls back to it. Malformed files fail.
 * @param dirName - skill directory slug
 * @param markdown - raw SKILL.md contents
 * @returns Effect resolving to the skill, failing on malformed input
 */
export const decodeSkillFile = (
  dirName: string,
  markdown: string,
): Effect.Effect<Skill, string> => {
  const parsed = parseSkillFile(markdown);

  if (parsed === null) return Effect.fail(`Malformed SKILL.md in '${dirName}'.`);
  const { fields, body } = parsed;
  const rawName = fieldString(fields, 'name');
  const name = rawName === undefined || rawName === '' ? dirName : rawName;

  return decodeUnknown({
    id: dirName,
    name,
    description: fieldString(fields, 'description') ?? '',
    skillId: fieldString(fields, 'id'),
    author: fieldString(fields, 'author'),
    version: fieldString(fields, 'version'),
    license: fieldString(fields, 'license'),
    groups: fieldStrings(fields, 'groups'),
    dependencies: fieldStrings(fields, 'dependencies'),
    diverged: hasMetadataFlag(markdown, 'diverged'),
    body,
  }).pipe(Effect.mapError(() => `Invalid skill '${dirName}'.`));
};

/**
 * Serialize a `Skill` to `SKILL.md` contents: frontmatter plus body.
 * Optional scalars and empty `groups` / `dependencies` drop their keys.
 * @param skill - skill to persist
 * @returns file contents
 */
export const encodeSkillFile = (skill: Skill): string => {
  const lines = ['---', `name: ${skill.name}`, `description: ${skill.description}`];

  if (skill.skillId !== undefined && skill.skillId !== '') lines.push(`id: ${skill.skillId}`);

  if (skill.author !== undefined && skill.author !== '') lines.push(`author: ${skill.author}`);

  if (skill.version !== undefined && skill.version !== '') lines.push(`version: ${skill.version}`);

  if (skill.license !== undefined && skill.license !== '') lines.push(`license: ${skill.license}`);

  if (skill.groups.length > 0) {
    lines.push('groups:');

    for (const group of skill.groups) lines.push(`  - ${group}`);
  }

  if (skill.dependencies.length > 0) {
    lines.push('dependencies:');

    for (const dependency of skill.dependencies) lines.push(`  - ${dependency}`);
  }

  if (skill.diverged === true) {
    lines.push('metadata:', '  diverged: true');
  }

  lines.push('---', '');

  if (skill.body !== '') lines.push(skill.body, '');

  return lines.join('\n');
};

/** Ownership class: montflow house rules vs generic/vendored skills. */
export type SkillKind = 'montflow' | 'normal';

/**
 * Namespace marking a montflow-owned skill. House rules and montflow
 * tooling skills are prefixed `mf-`; generic and vendored skills
 * keep their own name.
 */
export const MF_PREFIX = 'mf-';

/**
 * Classify a skill by directory name. Montflow-owned skills carry the
 * `mf-` namespace and are held to the full standard; every other
 * skill is generic/vendored and only has to exist.
 * @param name - skill directory slug
 * @returns the ownership class
 */
export const kindOf = (name: string): SkillKind =>
  name.startsWith(MF_PREFIX) ? 'montflow' : 'normal';

/** True when the skill is montflow-owned (held to the full standard). */
export const isMontflow = (name: string): boolean => kindOf(name) === 'montflow';

/** Slug pattern for skill directory names and the `name` field. */
export const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** `id` is exactly 16 lowercase hex chars (immutable, cross-referenceable). */
export const SKILL_ID_PATTERN = /^[0-9a-f]{16}$/;

/** Loose SemVer: `major.minor.patch` with optional prerelease/build. */
export const VERSION_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/** One mechanical check failure: which field broke, and why. */
export interface VerifyIssue {
  readonly field: string;
  readonly message: string;
}

/** Mechanical verification outcome for one `SKILL.md` file. */
export interface VerifyResult {
  readonly valid: boolean;
  readonly issues: ReadonlyArray<VerifyIssue>;
  /**
   * True when the skill was exempted from the standard by
   * `metadata.diverged: true`. A valid result here is a conscious
   * opt-out, not a pass.
   */
  readonly diverged?: boolean | undefined;
}

const issue = (field: string, message: string): VerifyIssue => ({ field, message });

/**
 * Mechanically verify a `SKILL.md` file against the full montflow
 * standard: required frontmatter (`name`, `description`, `id`, `author`,
 * `version`; `name` matching the directory) and a non-empty body. The body
 * shape is free, so vendored skills keep their own layout. Pure — no IO; the
 * caller supplies the raw file contents. Style (third person, trigger
 * terms, no filler) stays a human/agent review concern.
 * @param dirName - skill directory slug (the skill id)
 * @param markdown - raw SKILL.md contents
 * @returns the result; `valid` is true only with zero issues
 */
export const verifyStandardSkillFile = (dirName: string, markdown: string): VerifyResult => {
  const issues: Array<VerifyIssue> = [];
  const parsed = parseSkillFile(markdown);

  if (parsed === null) {
    return { valid: false, issues: [issue('frontmatter', 'Missing frontmatter block.')] };
  }

  const { fields, body } = parsed;
  const name = fieldString(fields, 'name');

  if (name === undefined || name.trim() === '') {
    issues.push(issue('name', 'Required frontmatter field is missing or empty.'));
  } else {
    if (name.length > 64) issues.push(issue('name', 'Must be 1-64 chars.'));

    if (!NAME_PATTERN.test(name))
      issues.push(issue('name', 'Must be lowercase alphanumeric groups joined by single hyphens.'));

    if (name !== dirName) issues.push(issue('name', `Must match the directory name '${dirName}'.`));
  }

  const description = fieldString(fields, 'description');

  if (description === undefined || description.trim() === '') {
    issues.push(issue('description', 'Required frontmatter field is missing or empty.'));
  } else if (description.length > 1024) {
    issues.push(issue('description', 'Must be 1-1024 chars.'));
  }

  const id = fieldString(fields, 'id');

  if (id === undefined || id.trim() === '') {
    issues.push(issue('id', 'Required frontmatter field is missing or empty.'));
  } else if (!SKILL_ID_PATTERN.test(id)) {
    issues.push(issue('id', 'Must be exactly 16 lowercase hex chars.'));
  }

  const author = fieldString(fields, 'author');

  if (author === undefined || author.trim() === '') {
    issues.push(issue('author', 'Required frontmatter field is missing or empty.'));
  }

  const version = fieldString(fields, 'version');

  if (version === undefined || version.trim() === '') {
    issues.push(issue('version', 'Required frontmatter field is missing or empty.'));
  } else if (!VERSION_PATTERN.test(version)) {
    issues.push(issue('version', 'Must be a SemVer string starting at 1.0.0.'));
  }

  for (const key of ['groups', 'dependencies'] as const) {
    const raw = fields[key];

    if (raw !== undefined && !Array.isArray(raw)) {
      issues.push(issue(key, 'Must be a YAML list.'));
    }
  }

  if (body === '') {
    issues.push(issue('body', 'Body instructions are missing or empty.'));
  }

  return { valid: issues.length === 0, issues };
};

/**
 * Mechanically verify one `SKILL.md`, dispatching on ownership. Montflow
 * skills (`mf-*`) are held to the full standard
 * ({@link verifyStandardSkillFile}); generic and vendored skills only
 * have to exist, so they verify as long as the caller read the file.
 * @param dirName - skill directory slug (the skill id)
 * @param markdown - raw SKILL.md contents
 * @returns the result; `valid` is true only with zero issues
 */
export const verifySkillFile = (dirName: string, markdown: string): VerifyResult => {
  if (!isMontflow(dirName)) return { valid: true, issues: [] };

  if (hasMetadataFlag(markdown, 'diverged')) {
    return { valid: true, issues: [], diverged: true };
  }

  return verifyStandardSkillFile(dirName, markdown);
};

/**
 * One generic verify status line for the detail-menu info panel, verdict
 * first — same `✓`/`✗` standard as {@link menuInfoLine} in the
 * interactive app.
 * @param result - result from {@link verifySkillFile}
 * @returns one status line for the panel
 */
export const verifyInfoLine = (result: VerifyResult): string => {
  if (result.diverged === true) return '\u2713 diverged';

  if (result.valid) return '\u2713 verified';
  const count = result.issues.length;

  return `\u2717 not verified \u2014 ${count} issue${count === 1 ? '' : 's'}`;
};

/** Presence of one required skill. Pure data for checklist UIs. */
export interface RequirementStatus {
  readonly name: string;
  readonly present: boolean;
}

/**
 * Find an installed skill by directory id, then frontmatter name.
 * @param skills - installed skills
 * @param name - skill id or name
 * @returns the match, if installed
 */
export const findInstalled = (skills: readonly Skill[], name: string): Skill | undefined =>
  skills.find((skill) => skill.id === name || skill.name === name);

/**
 * Check required skills against the installed set. Pure — adapters
 * (interactive, RPC, web) render the statuses however they present.
 * @param skills - installed skills
 * @param required - required skill names
 * @returns one status per required name, in order
 */
export const checkRequirements = (
  skills: readonly Skill[],
  required: readonly string[],
): ReadonlyArray<RequirementStatus> =>
  required.map((name) => ({ name, present: findInstalled(skills, name) !== undefined }));

/**
 * Names from a status list that are not installed.
 * @param statuses - statuses from {@link checkRequirements}
 * @returns missing names, in order
 */
export const missingRequirements = (
  statuses: readonly RequirementStatus[],
): ReadonlyArray<string> => statuses.flatMap((status) => (status.present ? [] : [status.name]));

/**
 * Resolve names to installed skills for agent injection: dependencies
 * first (transitive), deduplicated, missing names skipped.
 * @param skills - installed skills
 * @param names - skill names to inject
 * @returns installed skills in injection order
 */
export const resolveInjection = (
  skills: readonly Skill[],
  names: readonly string[],
): ReadonlyArray<Skill> => {
  const ordered: Array<Skill> = [];
  const seen = new Set<string>();

  const visit = (name: string): void => {
    const found = findInstalled(skills, name);

    if (found === undefined || seen.has(found.id)) return;
    seen.add(found.id);

    for (const dependency of found.dependencies) visit(dependency);
    ordered.push(found);
  };

  for (const name of names) visit(name);

  return ordered;
};

/**
 * Render injected skills as child-agent prompt context. Empty when none.
 * @param skills - skills to inject (from {@link resolveInjection})
 * @returns prompt section, or empty
 */
export const formatInjectedSkills = (skills: readonly Skill[]): string => {
  if (skills.length === 0) return '';
  const sections = skills.map((skill) => `### ${skill.id} — ${skill.description}\n\n${skill.body}`);

  return `\n\n## Injected skill context\n\nFollow these loaded skills while you work.\n\n${sections.join('\n\n')}`;
};
