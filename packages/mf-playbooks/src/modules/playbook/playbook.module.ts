import { linesOf, sectionOf } from '@montflow/cli';
import { Effect, Schema } from 'effect';
import * as Extension from '../extension/index.js';
import {
  type FieldValue,
  fieldString,
  parseMarkdown,
  renderMarkdown,
} from '../frontmatter/index.js';

/** Valid values for the optional `kind` frontmatter field. */
export const KINDS = ['primitive', 'execution', 'entry'] as const;

/** Playbook classification. */
export type PlaybookKind = (typeof KINDS)[number];

const KIND_SET: ReadonlySet<string> = new Set(KINDS);

/** True when `value` is a valid playbook `kind`. */
export const isValidKind = (value: string): value is PlaybookKind => KIND_SET.has(value);

/**
 * A playbook: a procedure an agent runs end to end. Stored as
 * `.agents/@montflow/playbooks/<name>/PLAYBOOK.md`. A consumer repo extends or
 * replaces one at `.agents/@montflow/playbooks/extensions/<name>/PLAYBOOK.md`
 * (see `../extension/`).
 *
 * Frontmatter holds `name`, `description`, an optional `kind`
 * (`primitive | execution | entry`), and four optional reference lists:
 * `skills` (directories under `.agents/skills`), `principles` (entries in the
 * principles store), `traits` (repository preferences), and `playbooks` (other
 * playbooks this one runs). The body is one `# Title`, a framing paragraph,
 * the steps or rules as a list, and an optional `## Reply` section naming
 * what the final reply must contain.
 */
export class Playbook extends Schema.Class<Playbook>('Playbook')({
  /** Slug name — matches the playbook directory. */
  name: Schema.NonEmptyString,
  /** One-line summary of what the playbook does. */
  description: Schema.String,
  /** Optional classification: `primitive`, `execution`, or `entry`. */
  kind: Schema.optional(Schema.Literals(KINDS)),
  /** The single `# Title` heading, or '' when absent. */
  title: Schema.String,
  /** Skill directory names under `.agents/skills`. */
  skills: Schema.Array(Schema.NonEmptyString),
  /** Principle names in `.agents/@montflow/principles`. */
  principles: Schema.Array(Schema.NonEmptyString),
  /** Repository preferences in `.agents/traits`. */
  traits: Schema.Array(Schema.NonEmptyString),
  /** Other playbooks this one runs. */
  playbooks: Schema.Array(Schema.NonEmptyString),
}) {}

/** Decode untrusted input into a `Playbook`. */
export const decodeUnknown = Schema.decodeUnknownEffect(Playbook);

/** The file every playbook directory holds. */
export const FILE = 'PLAYBOOK.md';

/** The shipped store, relative to the workspace root. */
export const STORE_DIR = ['.agents', '@montflow', 'playbooks'] as const;

/** The repo's extension store, read before the shipped one. */
export const EXTENSION_DIR = [
  '.agents',
  '@montflow',
  'playbooks',
  Extension.EXTENSIONS_DIR,
] as const;

/** The principles store a `principles:` entry resolves against. */
export const PRINCIPLES_DIR = ['.agents', '@montflow', 'principles'] as const;

/** The principles extension store a `principles:` entry also resolves against. */
export const PRINCIPLE_EXTENSION_DIR = [
  '.agents',
  '@montflow',
  'principles',
  Extension.EXTENSIONS_DIR,
] as const;

/** The file a principle directory holds. */
export const PRINCIPLE_FILE = 'PRINCIPLE.md';

/** The skills store a `skills:` entry resolves against. */
export const SKILLS_DIR = ['.agents', 'skills'] as const;

/** The file a skill directory holds. */
export const SKILL_FILE = 'SKILL.md';

/** The optional section naming what the final reply must contain. */
export const REPLY_HEADING = 'Reply';

/** The frontmatter lists that reference other stores. */
export const REFERENCE_FIELDS = ['skills', 'principles', 'traits', 'playbooks'] as const;

/** One reference list. */
export type ReferenceField = (typeof REFERENCE_FIELDS)[number];

/** How an `extends` extension merges: every reference list unions. */
export const KIND: Extension.Kind = { noun: 'playbook', lists: REFERENCE_FIELDS };

/** Slug pattern: lowercase alphanumeric groups joined by single hyphens. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * True when `name` is a valid playbook slug (lowercase, hyphen-separated).
 * @param name - candidate slug
 * @returns true for valid slugs
 */
export const isValidName = (name: string): boolean => SLUG_PATTERN.test(name);

/**
 * Severity of a mechanical issue. An `error` fails verification; a `warning`
 * is surfaced but never fails it.
 */
export type IssueSeverity = 'error' | 'warning';

/** One mechanical check failure: which field broke, why, and how hard. */
export interface VerifyIssue {
  readonly field: string;
  readonly message: string;
  /** Defaults to `error` when absent. */
  readonly severity?: IssueSeverity;
}

/** Mechanical verification outcome for one `PLAYBOOK.md` file. */
export interface VerifyResult {
  readonly valid: boolean;
  readonly issues: ReadonlyArray<VerifyIssue>;
}

/**
 * The installed references, gathered by the caller from the same workspace
 * root. When `principles` is `undefined`, the principles store is not
 * installed on disk and `principles:` references emit a warning instead of
 * errors.
 */
export interface References {
  /** Workspace root the stores were read from, named in findings. */
  readonly root: string;
  /** Directories under `.agents/skills` that hold a `SKILL.md`. */
  readonly skills?: ReadonlySet<string> | undefined;
  /**
   * Principle directories, shipped or extension, that hold a `PRINCIPLE.md`.
   * `undefined` signals that neither `.agents/@montflow/principles` nor
   * `.agents/@montflow/principles/extensions` exists on disk.
   */
  readonly principles?: ReadonlySet<string> | undefined;
  /** Undefined skips trait resolution in workspaces without @montflow/traits. */
  readonly traits?: ReadonlySet<string> | undefined;
  /** Playbook directories, shipped or extension, that hold a `PLAYBOOK.md`. */
  readonly playbooks?: ReadonlySet<string> | undefined;
  /** Workspace-relative files under `.agents/skills/<skill>/scripts/`. */
  readonly scripts: ReadonlySet<string>;
  /** Adjacency list of `playbook -> declared playbooks:` for DAG cycle detection. */
  readonly playbookGraph?: ReadonlyMap<string, ReadonlyArray<string>> | undefined;
}

/**
 * True when an issue fails verification; absent severity reads as `error`.
 * @param issue - one finding
 * @returns true for error-severity findings
 */
export const isError = (issue: VerifyIssue): boolean => (issue.severity ?? 'error') === 'error';

/**
 * Number of findings that fail verification.
 * @param issues - findings to count
 * @returns the error count
 */
export const errorCount = (issues: ReadonlyArray<VerifyIssue>): number =>
  issues.filter(isError).length;

/**
 * Number of advisory findings that never fail verification.
 * @param issues - findings to count
 * @returns the warning count
 */
export const warningCount = (issues: ReadonlyArray<VerifyIssue>): number =>
  issues.length - errorCount(issues);

const error = (field: string, message: string): VerifyIssue => ({ field, message });

/**
 * Body lines outside fenced code blocks, so a `#` comment or a numbered line
 * in a code sample is never read as structure.
 * @param body - markdown after the frontmatter block
 * @returns the lines outside fences, fence markers dropped
 */
const proseLines = (body: string): ReadonlyArray<string> =>
  linesOf(body)
    .filter((line) => !line.fenced)
    .map((line) => line.text);

/** Script paths in inline code spans, including commands with arguments. */
export const scriptPathsOf = (body: string): ReadonlyArray<string> =>
  proseLines(body).flatMap((line) =>
    Array.from(line.matchAll(/(?<!`)(`+)([^`]+)\1(?!`)/g), ([, , code]) =>
      (code?.match(/[^\s"'<>|;&]+/g) ?? []).filter((token) => /(?:^|\/)scripts\/.+/.test(token)),
    ).flat(),
  );

/**
 * The `# ` headings in a body, outside fenced code.
 * @param body - markdown after the frontmatter block
 * @returns heading texts, in order
 */
export const titlesOf = (body: string): ReadonlyArray<string> =>
  proseLines(body)
    .filter((line) => /^#\s+\S/.test(line))
    .map((line) => line.replace(/^#\s+/, '').trim());

/**
 * True when the body holds at least one list item, ordered (`1.`) or not (`-`),
 * outside fenced code.
 * @param body - markdown after the frontmatter block
 * @returns whether a list item exists
 */
export const hasListItem = (body: string): boolean =>
  proseLines(body).some((line) => /^\s*(?:\d+[.)]|[-*+])\s+\S/.test(line));

/**
 * The `## Reply` section's text, up to the next `#`/`##` heading.
 * @param body - markdown after the frontmatter block
 * @returns the trimmed section text, '' when empty, or undefined when absent
 */
export const replyOf = (body: string): string | undefined => {
  const lines = proseLines(body);
  const at = lines.findIndex((line) => new RegExp(`^##\\s+${REPLY_HEADING}\\s*$`).test(line));

  if (at === -1) return undefined;
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((line) => /^#{1,2}\s/.test(line));

  return (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
};

/**
 * The body text after the first `# ` heading.
 * @param body - markdown after the frontmatter block
 * @returns the trimmed text after the title, or '' when there is no title
 */
const afterTitle = (body: string): string => {
  const lines = body.split(/\r?\n/);
  const at = lines.findIndex((line) => /^#\s+\S/.test(line));

  if (at === -1) return '';

  return lines
    .slice(at + 1)
    .join('\n')
    .trim();
};

/**
 * Read one reference list. A scalar reads as undefined so the caller can
 * report the shape; a missing key reads as empty.
 * @param fields - parsed frontmatter fields
 * @param key - reference field name
 * @returns non-blank names, or undefined for a scalar value
 */
export const referenceList = (
  fields: Record<string, FieldValue>,
  key: ReferenceField,
): ReadonlyArray<string> | undefined => {
  const value = fields[key];

  if (value === undefined) return [];

  if (!Array.isArray(value)) return undefined;

  return value.filter((item) => item.trim() !== '');
};

/** What `create` and `modify` write to one extension's PLAYBOOK.md. */
export interface Draft extends Readonly<Record<ReferenceField, ReadonlyArray<string>>> {
  /** The extension directory slug. */
  readonly name: string;
  readonly description: string;
  /** One of {@link KINDS}. Absent or empty to leave it out. */
  readonly kind?: string | undefined;
  /** The shipped playbook this extension extends. Absent or empty to add or replace one. */
  readonly extends?: string | undefined;
  /** Markdown after the frontmatter. */
  readonly body: string;
}

const scalar = (key: string, value: string | undefined) =>
  value === undefined || value === '' ? [] : [[key, value] as const];

/**
 * Render a draft as a PLAYBOOK.md document in the shipped field order,
 * leaving out an empty `kind`, `extends`, or reference list.
 * @param draft - the extension to write
 * @returns the document, which `draftOf` reads back as the same draft
 */
export const render = (draft: Draft): string =>
  renderMarkdown(
    [
      ['name', draft.name],
      ...scalar('kind', draft.kind),
      ['description', draft.description],
      ...scalar('extends', draft.extends),
      ...REFERENCE_FIELDS.flatMap((key): ReadonlyArray<readonly [string, FieldValue]> =>
        draft[key].length === 0 ? [] : [[key, [...draft[key]]]],
      ),
    ],
    draft.body.trim(),
  );

/**
 * Read an extension file as a draft, so `modify` keeps the fields it does not
 * replace. A scalar where a list belongs reads as a one-item list.
 * @param name - the extension directory slug
 * @param markdown - raw PLAYBOOK.md contents
 * @returns the draft; a field the file lacks reads as empty
 */
export const draftOf = (name: string, markdown: string): Draft => {
  const parsed = parseMarkdown(markdown);
  const fields = parsed?.fields ?? {};

  const list = (key: ReferenceField): ReadonlyArray<string> => {
    const value = fields[key];

    if (value === undefined) return [];

    return Array.isArray(value) ? value : [value];
  };

  return {
    name,
    description: fieldString(fields, 'description') ?? '',
    kind: fieldString(fields, 'kind'),
    extends: fieldString(fields, 'extends'),
    skills: list('skills'),
    principles: list('principles'),
    traits: list('traits'),
    playbooks: list('playbooks'),
    body: (parsed?.body ?? markdown).trim(),
  };
};

/**
 * Find a cycle returning to `start` via `directDeps` and `graph`.
 * Returns the cycle path `[start, ..., start]`, or `undefined` when acyclic.
 */
export const findCycle = (
  start: string,
  directDeps: ReadonlyArray<string>,
  graph?: ReadonlyMap<string, ReadonlyArray<string>>,
): ReadonlyArray<string> | undefined => {
  if (directDeps.includes(start)) return [start, start];

  if (graph === undefined) return undefined;
  const visited = new Set<string>();

  const dfs = (node: string, path: ReadonlyArray<string>): ReadonlyArray<string> | undefined => {
    if (node === start) return [...path, start];

    if (visited.has(node)) return undefined;
    visited.add(node);
    const nextDeps = graph.get(node) ?? [];

    for (const next of nextDeps) {
      const found = dfs(next, [...path, node]);

      if (found !== undefined) return found;
    }

    return undefined;
  };

  for (const dep of directDeps) {
    const found = dfs(dep, [start]);

    if (found !== undefined) return found;
  }

  return undefined;
};

/**
 * Read one list of dependencies from raw markdown. Missing and scalar fields yield no references.
 */
export const playbookRefsOf = (
  markdown: string,
  key: ReferenceField = 'playbooks',
): ReadonlyArray<string> => {
  const parsed = parseMarkdown(markdown);

  if (parsed === null) return [];

  return referenceList(parsed.fields, key) ?? [];
};

/**
 * One heading section of a PLAYBOOK.md body, frontmatter excluded.
 * @param markdown - raw PLAYBOOK.md contents
 * @param heading - heading text to find, without `#` marks
 * @returns the section's Markdown, or undefined when absent or the file has no frontmatter
 */
export const sectionOfFile = (markdown: string, heading: string): string | undefined => {
  const parsed = parseMarkdown(markdown);

  if (parsed === null) return undefined;

  return sectionOf(parsed.body.trim(), heading);
};

/** One requested playbook and the descendants it brings into the batch first. */
export interface TreeRoot {
  readonly name: string;
  /** New descendants in preorder, missing ones included, requested playbooks excluded. */
  readonly descendants: ReadonlyArray<string>;
}

/** The `playbooks:` tree under a batch of requested playbooks. */
export interface Tree {
  readonly roots: ReadonlyArray<TreeRoot>;
  /** `skills:` across every node, first-seen order. */
  readonly skills: ReadonlyArray<string>;
  /** `principles:` across every node, first-seen order. */
  readonly principles: ReadonlyArray<string>;
  readonly traits: ReadonlyArray<string>;
  /** Descendants named in frontmatter but absent from the store. */
  readonly missing: ReadonlyArray<string>;
  /** Each cycle reachable from the batch, as `[a, ..., a]`. */
  readonly cycles: ReadonlyArray<ReadonlyArray<string>>;
}

/**
 * Walk the `playbooks:` tree under `roots`: preorder DFS with one visited set
 * across the batch, so each playbook appears once. A missing child is listed,
 * never entered; a cycle is recorded, never followed.
 * @param texts - resolved PLAYBOOK.md contents by name
 * @param roots - requested playbook names, in order
 * @returns the roots with their descendants, the unioned references, missing children, and cycles
 */
export const walkTree = (
  texts: ReadonlyMap<string, string>,
  roots: ReadonlyArray<string>,
): Tree => {
  const graph = new Map<string, ReadonlyArray<string>>(
    Array.from(texts, ([name, text]) => [name, playbookRefsOf(text)]),
  );

  const requested = [...new Set(roots)];
  const seen = new Set(requested);
  const skills = new Set<string>();
  const principles = new Set<string>();
  const traits = new Set<string>();
  const missing: Array<string> = [];
  const cycles: Array<ReadonlyArray<string>> = [];

  const visit = (name: string, descendants: Array<string>): void => {
    const fields = parseMarkdown(texts.get(name) ?? '')?.fields ?? {};

    for (const skill of referenceList(fields, 'skills') ?? []) skills.add(skill);

    for (const principle of referenceList(fields, 'principles') ?? []) principles.add(principle);

    for (const trait of referenceList(fields, 'traits') ?? []) traits.add(trait);
    const children = graph.get(name) ?? [];

    if (!cycles.some((cycle) => cycle.includes(name))) {
      const cycle = findCycle(name, children, graph);

      if (cycle !== undefined) cycles.push(cycle);
    }

    for (const child of children) {
      if (seen.has(child)) continue;
      seen.add(child);
      descendants.push(child);

      if (texts.has(child)) visit(child, descendants);
      else missing.push(child);
    }
  };

  const treeRoots: Array<TreeRoot> = [];

  for (const name of requested) {
    const descendants: Array<string> = [];
    visit(name, descendants);
    treeRoots.push({ name, descendants });
  }

  return {
    roots: treeRoots,
    skills: [...skills],
    principles: [...principles],
    traits: [...traits],
    missing,
    cycles,
  };
};

/** How `formatForDisplay` renders a batch. */
export interface DisplayOptions {
  /** Print each requested playbook's new descendants right after it. */
  readonly deep?: boolean | undefined;
  /** Descendants whose body `deep` leaves out; the footer marks them skipped. */
  readonly skip?: ReadonlyArray<string> | undefined;
  /** Append the `mf traits evaluate` completion step when `@montflow/traits` is installed. */
  readonly traitsInstalled?: boolean | undefined;
}

/**
 * Render a batch for `show` / positional shorthand: each requested body
 * without YAML frontmatter (with `deep`, each followed by its new descendants'
 * bodies), then one required-context footer for the whole `playbooks:` tree
 * whenever it holds a principle, skill, descendant, cycle, or installed traits
 * completion step.
 * @param texts - resolved PLAYBOOK.md contents by name
 * @param roots - requested playbook names, in order, each present in `texts`
 * @param options - `deep`, `skip`, and `traitsInstalled`
 * @returns body-only text with optional context footer, ending in `\n`
 */
export const formatForDisplay = (
  texts: ReadonlyMap<string, string>,
  roots: ReadonlyArray<string>,
  options: DisplayOptions = {},
): string => {
  const tree = walkTree(texts, roots);
  const skip = new Set(options.skip ?? []);
  const missing = new Set(tree.missing);

  const printed = tree.roots.flatMap(({ name, descendants }) => [
    name,
    ...(options.deep === true
      ? descendants.filter((child) => !skip.has(child) && !missing.has(child))
      : []),
  ]);

  const shown = new Set(printed);
  const descendants = tree.roots.flatMap((root) => root.descendants);
  const bullets: Array<string> = [];

  if (tree.principles.length > 0) {
    bullets.push(
      `- principles: ${tree.principles.join(', ')}\n  Run: mf principles ${tree.principles.join(',')}`,
    );
  }

  if (tree.skills.length > 0) {
    bullets.push(
      [
        `- skills: ${tree.skills.join(', ')}`,
        ...tree.skills.map((skill) => `  Run: mf skills show ${skill}`),
      ].join('\n'),
    );
  }

  if (descendants.length > 0) {
    const labels = descendants.map((name) =>
      missing.has(name) ? `${name} (missing)` : skip.has(name) ? `${name} (skipped)` : name,
    );

    const pending = descendants.filter(
      (name) => !shown.has(name) && !skip.has(name) && !missing.has(name),
    );

    bullets.push(
      [
        `- playbooks: ${labels.join(', ')}`,
        ...(pending.length === 0 ? [] : [`  Run: mf playbooks ${pending.join(',')}`]),
      ].join('\n'),
    );
  }

  for (const cycle of tree.cycles) bullets.push(`- warning: playbook cycle ${cycle.join(' -> ')}`);

  if (options.traitsInstalled === true) {
    bullets.push(
      tree.traits.length > 0
        ? [
            `- traits: ${tree.traits.join(', ')}`,
            `  Before declaring this playbook done, run: mf traits evaluate --traits ${tree.traits.join(',')} --dir "$PWD"`,
          ].join('\n')
        : [
            '- traits: all',
            '  Before declaring this playbook done, run: mf traits evaluate --dir "$PWD"',
          ].join('\n'),
    );
  }

  const bodies = printed
    .map((name) => {
      const markdown = texts.get(name) ?? '';

      return (parseMarkdown(markdown)?.body ?? markdown).trim();
    })
    .filter((body) => body !== '')
    .map((body) => `${body}\n`)
    .join('\n');

  if (bullets.length === 0) return bodies;

  return `${bodies}\n---\nMake sure you have in context:\n${bullets.join('\n')}\n`;
};

/** Where each reference list resolves, for the finding text. */
const STORE_OF = {
  skills: `${SKILLS_DIR.join('/')}/<name>/${SKILL_FILE}`,
  principles: `${PRINCIPLES_DIR.join('/')}/<name>/${PRINCIPLE_FILE}`,
  traits: '.agents/traits/<name>.md',
  playbooks: `${STORE_DIR.join('/')}/<name>/${FILE}`,
} satisfies Record<ReferenceField, string>;

/** The singular noun for each reference list, for the finding text. */
const NOUN_OF = {
  skills: 'Skill',
  principles: 'Principle',
  traits: 'Trait',
  playbooks: 'Playbook',
} satisfies Record<ReferenceField, string>;

/**
 * Mechanically verify a `PLAYBOOK.md` file: frontmatter present and readable,
 * `name` a slug equal to the directory, a non-empty `description`, optional
 * `kind` (`primitive | execution | entry`), exactly one `# Title`, a non-empty
 * body after it, a non-empty `## Reply` when one is present, acyclic
 * `playbooks:` references, and every `skills`/`principles`/`traits`/`playbooks` entry
 * resolved against `references`. When `references.principles` is `undefined`,
 * `principles:` references emit a warning noting that principles are not
 * installed rather than failing verification.
 * @param dirName - playbook directory slug
 * @param markdown - raw PLAYBOOK.md contents
 * @param references - installed names, script paths, and playbook DAG
 * @returns the result; `valid` is true only with zero error issues
 */
export const verifyFile = (
  dirName: string,
  markdown: string,
  references?: References,
): VerifyResult => {
  const parsed = parseMarkdown(markdown);

  if (parsed === null) {
    return {
      valid: false,
      issues: [error('frontmatter', 'Missing or unterminated `---` frontmatter block.')],
    };
  }

  const issues: Array<VerifyIssue> = [];

  for (const line of parsed.invalidLines) {
    issues.push(error('frontmatter', `Line ${line} is not a \`key: value\` pair or list item.`));
  }

  const name = fieldString(parsed.fields, 'name') ?? '';

  if (name.trim() === '') {
    issues.push(error('name', 'Required frontmatter field is missing or empty.'));
  } else {
    if (!isValidName(name))
      issues.push(error('name', 'Must be lowercase alphanumeric groups joined by single hyphens.'));

    if (name !== dirName) issues.push(error('name', `Must match the directory name '${dirName}'.`));
  }

  const description = (fieldString(parsed.fields, 'description') ?? '').trim();

  if (description === '')
    issues.push(error('description', 'Required frontmatter field is missing or empty.'));
  const rawKind = parsed.fields['kind'];

  if (rawKind !== undefined) {
    if (Array.isArray(rawKind) || !isValidKind(rawKind)) {
      issues.push(error('kind', `Must be one of: ${KINDS.join(', ')}.`));
    }
  }

  for (const key of REFERENCE_FIELDS) {
    const names = referenceList(parsed.fields, key);

    if (names === undefined) {
      issues.push(error(key, 'Must be a YAML list of names.'));
      continue;
    }

    if (key === 'playbooks' && names.length > 0) {
      const cycle = findCycle(dirName, names, references?.playbookGraph);

      if (cycle !== undefined) {
        issues.push(error('playbooks', `Circular playbook reference: ${cycle.join(' -> ')}.`));
      }
    }

    if (references === undefined) continue;

    if (key === 'principles' && references.principles === undefined) {
      if (names.length > 0) {
        issues.push({
          field: 'principles',
          message: `Principles store not installed (${PRINCIPLES_DIR.join('/')}); skipping principle reference resolution.`,
          severity: 'warning',
        });
      }

      continue;
    }

    const known = references[key];

    if (known === undefined) continue;

    for (const entry of names) {
      if (known.has(entry)) continue;
      issues.push(
        error(
          key,
          `${NOUN_OF[key]} '${entry}' does not exist at ${references.root}/${STORE_OF[key].replace('<name>', entry)}.`,
        ),
      );
    }
  }

  for (const script of scriptPathsOf(parsed.body)) {
    if (!/^\.agents\/skills\/[^/]+\/scripts\//.test(script)) {
      issues.push(error('scripts', `Anchor '${script}' at .agents/skills/<skill>/scripts/.`));
    } else if (references !== undefined && !references.scripts.has(script)) {
      issues.push(
        error('scripts', `Script '${script}' does not exist at ${references.root}/${script}.`),
      );
    }
  }

  const titles = titlesOf(parsed.body);

  if (titles.length === 0) issues.push(error('body', 'Missing `# Title` heading.'));

  if (titles.length > 1)
    issues.push(error('body', `Expected one \`# Title\` heading, found ${titles.length}.`));

  if (titles.length > 0 && afterTitle(parsed.body) === '')
    issues.push(error('body', 'Empty body after the `# Title` heading.'));

  if (replyOf(parsed.body) === '')
    issues.push(error('body', `Empty \`## ${REPLY_HEADING}\` section.`));

  if (titles.length > 0 && afterTitle(parsed.body) !== '' && !hasListItem(parsed.body))
    issues.push({
      field: 'body',
      message: 'No list item: number the steps (`1.`) or list the rules (`-`).',
      severity: 'warning',
    });

  return { valid: !issues.some(isError), issues };
};

/**
 * Decode one `PLAYBOOK.md` file. The directory name is the id; frontmatter
 * `name` falls back to it. A file with no frontmatter block fails.
 * @param dirName - playbook directory slug
 * @param markdown - raw PLAYBOOK.md contents
 * @returns Effect resolving to the playbook, failing on malformed input
 */
export const decodeFile = (dirName: string, markdown: string): Effect.Effect<Playbook, string> => {
  const parsed = parseMarkdown(markdown);

  if (parsed === null) return Effect.fail(`Malformed ${FILE} in '${dirName}'.`);
  const fields = parsed.fields;
  const rawName = fieldString(fields, 'name') ?? '';
  const rawKind = fieldString(fields, 'kind');

  return decodeUnknown({
    name: rawName === '' ? dirName : rawName,
    description: fieldString(fields, 'description') ?? '',
    kind: rawKind,
    title: titlesOf(parsed.body)[0] ?? '',
    skills: referenceList(fields, 'skills') ?? [],
    principles: referenceList(fields, 'principles') ?? [],
    traits: referenceList(fields, 'traits') ?? [],
    playbooks: referenceList(fields, 'playbooks') ?? [],
  }).pipe(Effect.mapError(() => `Invalid playbook '${dirName}'.`));
};
