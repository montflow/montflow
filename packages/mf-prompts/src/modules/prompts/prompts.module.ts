import { Effect, Result, Schema, SchemaGetter } from 'effect';
import * as TemplateEngine from '../template-engine/index.js';

/**
 * A visibility condition: the variable exists only when an earlier, discrete
 * variable holds a chosen value. Exactly one of `equals` (a `select` option)
 * or `truthy` (a `confirm`'s non-empty value) belongs on disk; the verifier
 * rejects both or neither. `equals` is kept as a plain string so a malformed
 * value reaches verification instead of failing the decode.
 */
export const VariableCondition = Schema.Struct({
  /** Name of the earlier variable that decides visibility. */
  controller: Schema.NonEmptyString,
  /** Visible when the controller's value equals this `select` option. */
  equals: Schema.optionalKey(Schema.String),
  /** Visible when the controller's value is non-empty; the literal `true`. */
  truthy: Schema.optionalKey(Schema.Literal(true)),
});

/** A visibility condition as resolution and verification see it. */
export type VariableCondition = Schema.Schema.Type<typeof VariableCondition>;

/**
 * One template variable, in its *resolved* form: every field has a value, so
 * callers never write `?? true` or `?? ''`. On disk the fields below
 * `name` are optional and omitted when they hold their default — see
 * {@link VariableEntry}, which also still accepts the bare-string form
 * (`"files"`) that pre-schema prompt files used.
 */
export class Variable extends Schema.Class<Variable>('PromptVariable')({
  /** Identifier used in the template as `{{name}}` and in the run dialog. */
  name: Schema.NonEmptyString,
  /** Human-readable label for the run dialog. Defaults to `name`. */
  label: Schema.String,
  /** Help text under the field in the run dialog. Empty when unstated. */
  description: Schema.String,
  /**
   * `text` (single line), `textarea` (multi-line), a `select` list, or a
   * boolean `confirm` whose canonical values are `"yes"` and `""`.
   */
  type: Schema.Literals(['text', 'textarea', 'select', 'confirm']),
  /** Allowed values for a `select`; empty for every other type. */
  options: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  /** Dynamic option source, such as the specs in this workspace. */
  source: Schema.optionalKey(Schema.Literals(['specs'])),
  /**
   * True when the owning CLI computes this value and no dialog should ask for
   * it. The generic prompt picker skips internal variables and refuses a
   * prompt whose required values are internal.
   */
  internal: Schema.optionalKey(Schema.Boolean),
  /**
   * True when the run dialog must collect a value before the prompt can
   * dispatch. Defaults to true, which preserves the pre-schema behaviour
   * where every `{{name}}` had to be filled in.
   */
  required: Schema.Boolean,
  /**
   * Value used when the user leaves the field blank, and the value an
   * `{{#if name}}` guard tests. Empty means "no fallback", so the guard is
   * false unless the user actually supplied something. See `GRAMMAR`.
   */
  default: Schema.String,
  /**
   * Absent means always visible. A present condition hides the variable — and
   * clears any stale supplied answer — while the controller's effective value
   * does not match. See {@link isVisible}.
   */
  when: Schema.optionalKey(VariableCondition),
}) {}

/** The on-disk shape of a variable: only `name` is required. */
const VariableFile = Schema.Struct({
  name: Schema.NonEmptyString,
  label: Schema.optionalKey(Schema.String),
  description: Schema.optionalKey(Schema.String),
  type: Schema.optionalKey(Schema.Literals(['text', 'textarea', 'select', 'confirm'])),
  options: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  source: Schema.optionalKey(Schema.Literals(['specs'])),
  internal: Schema.optionalKey(Schema.Boolean),
  required: Schema.optionalKey(Schema.Boolean),
  default: Schema.optionalKey(Schema.String),
  when: Schema.optionalKey(VariableCondition),
});

/** The optional-field JSON shape `encode` writes, with defaults left out. */
interface VariableFileValue {
  readonly name: string;
  readonly label?: string;
  readonly description?: string;
  readonly type?: 'text' | 'textarea' | 'select' | 'confirm';
  readonly options?: readonly string[];
  readonly source?: 'specs';
  readonly internal?: boolean;
  readonly required?: boolean;
  readonly default?: string;
  readonly when?: VariableCondition;
}

/** The minimal JSON shape of a condition, with only the present form. */
interface ConditionFileValue {
  readonly controller: string;
  readonly equals?: string;
  readonly truthy?: true;
}

/** A `variables` entry in either accepted on-disk form. */
const VariableSource = Schema.Union([Schema.String, VariableFile]);

/** A variable file being filled in, so fields left at their default can be omitted. */
interface MutableVariableFile {
  name: string;
  label?: string;
  description?: string;
  type?: 'text' | 'textarea' | 'select' | 'confirm';
  options?: Array<string>;
  source?: 'specs';
  internal?: boolean;
  required?: boolean;
  default?: string;
  when?: ConditionFileValue;
}

/**
 * Narrow a union member to the legacy bare-name form. Written as its own
 * function so the discriminator is stated once, with its contract.
 */
const isBareName = (entry: string | VariableFileValue): entry is string =>
  // oxlint-disable-next-line anti-slop/no-runtime-typeof -- `entry` is the declared union `string | VariableFileValue` produced by `VariableSource`; `typeof` picks which arm of that contract to fill in, not an unparsed value.
  typeof entry === 'string';

/** A condition file being built, before its optional form is chosen. */
interface MutableConditionFile {
  controller: string;
  equals?: string;
  truthy?: true;
}

/** Minimal JSON for a condition: only the controller and the chosen form. */
const toConditionFile = (condition: VariableCondition): ConditionFileValue => {
  const file: MutableConditionFile = { controller: condition.controller };

  if (condition.equals !== undefined) file.equals = condition.equals;

  if (condition.truthy === true) file.truthy = true;

  return file;
};

/** Fully-defaulted JSON for a variable, as `encode` writes it. */
const toFile = (variable: Variable): VariableFileValue => {
  const file: MutableVariableFile = { name: variable.name };

  if (variable.label !== variable.name) file.label = variable.label;

  if (variable.description !== '') file.description = variable.description;

  if (variable.type !== 'text') file.type = variable.type;

  if (
    variable.type !== 'confirm' &&
    variable.options !== undefined &&
    variable.options.length > 0
  ) {
    file.options = [...variable.options];
  }

  if (variable.source !== undefined) file.source = variable.source;

  if (variable.internal === true) file.internal = true;

  // A confirm carries no `required`: unchecked ("") is a valid no answer, so
  // writing `"required": false` would be default noise the kind never means.
  if (!variable.required && variable.type !== 'confirm') file.required = false;

  // A confirm carries no `default` or `options`: writing either would preserve
  // a field the kind does not mean, and verification rejects it.
  if (variable.type !== 'confirm' && variable.default !== '') file.default = variable.default;

  // A variable without a condition encodes exactly as it did before `when`
  // existed: no key, no default-shaped object.
  if (variable.when !== undefined) file.when = toConditionFile(variable.when);

  return file;
};

/** Every field of a variable, resolved — the shape `decode` fills in. */
interface ResolvedVariableFile {
  readonly name: string;
  readonly label: string;
  readonly description: string;
  readonly type: 'text' | 'textarea' | 'select' | 'confirm';
  readonly options: ReadonlyArray<string>;
  readonly source?: 'specs';
  readonly internal?: boolean;
  readonly required: boolean;
  readonly default: string;
  readonly when?: VariableCondition;
}

/** Fill in every default a `variables` entry left out. */
const resolveFile = (entry: string | VariableFileValue): ResolvedVariableFile => {
  if (isBareName(entry)) {
    return {
      name: entry,
      label: entry,
      description: '',
      type: 'text',
      options: [],
      required: true,
      default: '',
    };
  }

  const type = entry.type ?? 'text';

  // A confirm is a boolean: unchecked ("") is the no answer. A missing
  // `required` therefore resolves to false, but a stated field is preserved —
  // verification must be able to diagnose `options`, `default`, or `required`
  // on a confirm instead of silently erasing it before it is checked.
  const resolved: ResolvedVariableFile = {
    name: entry.name,
    label: entry.label ?? entry.name,
    description: entry.description ?? '',
    type,
    options: entry.options ?? [],
    required: type === 'confirm' ? (entry.required ?? false) : (entry.required ?? true),
    default: entry.default ?? '',
  };

  const withSource = entry.source === undefined ? resolved : { ...resolved, source: entry.source };
  const withInternal = entry.internal === true ? { ...withSource, internal: true } : withSource;

  return entry.when === undefined ? withInternal : { ...withInternal, when: entry.when };
};

/**
 * One `variables` entry as it may appear in a prompt file: a bare name
 * (the legacy form, meaning "required, no default") or an object.
 * `VariableEntry` normalizes either into a resolved {@link Variable} and
 * encodes back to the minimal object form, so a legacy `"files"` entry
 * round-trips to `{"name": "files"}` and never grows default noise.
 */
export const VariableEntry = Schema.decodeTo<typeof Variable, typeof VariableSource>(Variable, {
  decode: SchemaGetter.transform(resolveFile),
  encode: SchemaGetter.transform(toFile),
})(VariableSource);

/**
 * A stored prompt template: a versioned, parameterized prompt plus the
 * metadata a run dialog needs. The class is the schema and the type in one:
 * `Prompt` decodes/encodes/makes, `Prompt` annotates values.
 *
 * The template is Handlebars restricted to a closed grammar — see
 * `TemplateEngine.GRAMMAR` for the full list and `authoringRules` for the
 * rules as an agent needs them. In short: `{{name}}` substitutes,
 * `{{#if name}}` / `{{#unless name}}` branch on whether the variable has a
 * value, and nothing else is allowed.
 *
 * Persisted by the consuming extension (e.g. `.agents/@montflow/prompts/`);
 * this package holds no filesystem code.
 */
export class Prompt extends Schema.Class<Prompt>('Prompt')({
  /** File slug — matches the prompt file name. */
  name: Schema.NonEmptyString,
  /** One-line summary shown in list views. */
  description: Schema.String,
  /** Prompt text in the restricted Handlebars grammar (may start empty). */
  template: Schema.String,
  /** Declared variables, in first-appearance order — the run dialog layout. */
  variables: Schema.Array(VariableEntry),
  /** Skill names (SKILL.md frontmatter `name:`) loaded into the run's context. */
  skills: Schema.Array(Schema.NonEmptyString),
  /** Preferred model as `provider/model-id`, or '' when unset. */
  model: Schema.String,
}) {}

/** Every template variable, required, with no default. */
export const requiredVariable = (name: string): Variable =>
  new Variable({
    name,
    label: name,
    description: '',
    type: 'text',
    options: [],
    required: true,
    default: '',
  });

/**
 * Create a prompt, deriving `variables` from the template when not given.
 * @param name - file slug for the prompt
 * @param template - prompt template
 * @param description - one-line summary shown in list views
 * @param model - preferred model as `provider/model-id`, or '' when unset
 * @param variables - declared variables for the run dialog
 * @param skills - skill names loaded into the run's context
 * @returns the new prompt
 */
export const make = (
  name: string,
  template: string,
  description = '',
  model = '',
  variables?: readonly Variable[],
  skills: readonly string[] = [],
): Prompt =>
  new Prompt({
    name,
    description,
    template,
    variables: variables ?? templateVariables(template).map(requiredVariable),
    skills: [...skills],
    model,
  });

/** Slug pattern: lowercase alphanumeric groups joined by single hyphens. */
export const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/**
 * True when `name` is a valid prompt slug (lowercase, hyphen-separated).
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

/** Decode untrusted input (JSON files, RPC payloads) into a `Prompt`. */
export const decodeUnknown = Schema.decodeUnknownEffect(Prompt);

/** Encode a `Prompt` for persistence (JSON files, RPC payloads). */
export const encode = Schema.encodeSync(Prompt);

/** Schema that decodes/encodes a whole prompt file to/from a JSON string. */
export const FromJson = Schema.fromJsonString(Prompt);

/**
 * Every variable name the template mentions, in first-appearance order, whether
 * it is substituted (`{{name}}`) or guards a branch (`{{#if name}}`). The
 * template is the source of truth for the run dialog layout; `variables` must
 * mirror this list exactly.
 *
 * Falls back to an empty list when the template does not parse — `verify` is
 * what reports the syntax error, and a UI that lists nothing is better than
 * one that throws.
 * @param template - prompt template
 * @returns variable names in first-appearance order
 */
export const templateVariables = (template: string): readonly string[] =>
  TemplateEngine.inspect(template).variables;

/** A template's analysis: referenced names, guarded names, and template issues. */
export const analyze = (template: string): TemplateEngine.TemplateAnalysis =>
  TemplateEngine.inspect(template);

/** True when the template parses and stays inside the allowed grammar. */
export const isValidTemplate = (template: string): boolean => TemplateEngine.isValid(template);

/** A supplied value, treating the empty string as "not supplied". */
const suppliedOrEmpty = (values: Readonly<Record<string, string>>, name: string): string => {
  const supplied = values[name];

  return supplied !== undefined && supplied !== '' ? supplied : '';
};

/**
 * A variable's effective value: the user's value when non-empty, otherwise its
 * `default`, otherwise `''`. This is the value a guard tests and the value a
 * controller's condition compares against.
 * @param variable - declared variable
 * @param values - collected user values by name
 * @returns the effective value
 */
export const effectiveValue = (
  variable: Variable,
  values: Readonly<Record<string, string>>,
): string => suppliedOrEmpty(values, variable.name) || variable.default;

/**
 * Whether an effective value satisfies a condition's chosen form. A condition
 * carrying neither form (or both) is malformed, and a malformed condition
 * fails closed: rendering must never expose a branch verification would refuse.
 */
const conditionMatches = (condition: VariableCondition, value: string): boolean => {
  if (condition.equals !== undefined && condition.truthy !== undefined) return false;

  if (condition.equals !== undefined) return value === condition.equals;

  if (condition.truthy === true) return value !== '';

  return false;
};

/**
 * Visibility at one declared position. Conditions only point backwards (the
 * verifier enforces that), so every recursive step moves to a strictly earlier
 * index and the walk terminates without any cycle bookkeeping. An unusable
 * link — an unknown, later, or non-discrete controller — fails closed, so a
 * malformed list hides the dependent instead of exposing a stale branch.
 */
const isVisibleAt = (
  index: number,
  variables: ReadonlyArray<Variable>,
  values: Readonly<Record<string, string>>,
): boolean => {
  const variable = variables[index];

  if (variable?.when === undefined) return true;
  const when = variable.when;
  const controllerIndex = variables.findIndex((candidate) => candidate.name === when.controller);
  const controller = controllerIndex < 0 ? undefined : variables[controllerIndex];

  if (controller === undefined || controllerIndex >= index) return false;
  // Widened so a text/textarea controller is refused instead of compared.
  const controllerType: string = controller.type;

  if (controllerType !== 'select' && controllerType !== 'confirm') return false;

  if (!isVisibleAt(controllerIndex, variables, values)) return false;

  return conditionMatches(when, effectiveValue(controller, values));
};

/**
 * The one visibility rule in the package: a variable without `when` is always
 * visible; otherwise it is visible exactly when its controller is visible and
 * the controller's effective value matches the condition. A hidden controller
 * therefore hides every dependent, recursively.
 * @param name - variable name to test
 * @param variables - declared variables
 * @param values - collected user values by name
 * @returns true when the variable is visible
 */
export const isVisible = (
  name: string,
  variables: ReadonlyArray<Variable>,
  values: Readonly<Record<string, string>>,
): boolean => {
  const index = variables.findIndex((variable) => variable.name === name);

  return index < 0 ? true : isVisibleAt(index, variables, values);
};

/**
 * The variables a run may ask about, in declaration (first-appearance) order.
 * Consumers use this so a hidden branch is never presented, always through
 * {@link isVisible}, never by re-deriving a condition.
 * @param variables - declared variables
 * @param values - collected user values by name
 * @returns the visible variables, in declared order
 */
export const visibleVariables = (
  variables: ReadonlyArray<Variable>,
  values: Readonly<Record<string, string>>,
): ReadonlyArray<Variable> =>
  variables.filter((variable) => isVisible(variable.name, variables, values));

/**
 * Effective value of each declared variable for a set of collected answers.
 * A hidden variable resolves to `''`, dropping any stale supplied answer, so
 * its `{{#if}}` takes the `{{else}}` branch and its `{{name}}` substitutes
 * nothing. A visible variable keeps the supplied value, else its `default`,
 * else `''`.
 * @param variables - declared variables
 * @param values - collected user values by name
 * @returns one resolved value per declared variable, in declared order
 */
export const resolveValues = (
  variables: ReadonlyArray<Variable>,
  values: Readonly<Record<string, string>>,
): ReadonlyArray<{ readonly name: string; readonly value: string }> =>
  variables.map((variable) => ({
    name: variable.name,
    value: isVisible(variable.name, variables, values) ? effectiveValue(variable, values) : '',
  }));

/**
 * Names the user still has to answer before the prompt can dispatch: visible,
 * declared `required`, and with an empty effective value. A hidden required
 * variable is never missing.
 * @param variables - declared variables
 * @param values - collected user values by name
 * @returns the outstanding names, in declared order
 */
export const missingRequired = (
  variables: ReadonlyArray<Variable>,
  values: Readonly<Record<string, string>>,
): readonly string[] => {
  const visible = new Set(visibleVariables(variables, values).map((variable) => variable.name));

  return resolveValues(variables, values)
    .filter((entry) => {
      const variable = variables.find((candidate) => candidate.name === entry.name);

      // A confirm's empty value is its "no" answer, never a missing value.
      return (
        visible.has(entry.name) &&
        variable?.required === true &&
        variable.type !== 'confirm' &&
        entry.value === ''
      );
    })
    .map((entry) => entry.name);
};

/**
 * Render a template to text with collected values. Declared variables are
 * resolved (see {@link resolveValues}) and every one is passed to the
 * template, so an untaken branch can never reference a missing name.
 * @param template - prompt template
 * @param variables - declared variables
 * @param values - collected user values by name
 * @returns the rendered text
 */
export const renderToString = (
  template: string,
  variables: ReadonlyArray<Variable>,
  values: Readonly<Record<string, string>>,
): string =>
  TemplateEngine.render(template, TemplateEngine.buildContext(resolveValues(variables, values)));

/**
 * True when a template references the given name, either to substitute it or
 * to guard a branch on it.
 * @param template - prompt template
 * @param name - variable name to look for
 * @returns true when the template uses the variable
 */
export const usesVariable = (template: string, name: string): boolean =>
  templateVariables(template).includes(name);

/**
 * Render a prompt's template, failing on an empty template or a template that
 * does not compile.
 * @param prompt - prompt descriptor
 * @param values - collected variable values by name
 * @returns Effect resolving to the rendered template
 */
export const renderPrompt = (
  prompt: Prompt,
  values: Readonly<Record<string, string>>,
): Effect.Effect<string, string> => {
  if (prompt.template === '') {
    return Effect.fail(`prompt '${prompt.name}' has an empty template`);
  }

  return Effect.try(() => renderToString(prompt.template, prompt.variables, values)).pipe(
    Effect.mapError((cause) =>
      cause instanceof Error ? cause.message : `prompt '${prompt.name}' failed to render`,
    ),
  );
};

/**
 * Severity of a mechanical issue. An `error` fails verification; a `warning`
 * is surfaced but never fails it, so a finding that may not apply to every
 * checkout (e.g. a skill that only exists locally) does not red-out CI.
 */
export type IssueSeverity = 'error' | 'warning';

/** One mechanical check failure: which field broke, why, and how hard. */
export interface VerifyIssue {
  readonly field: string;
  readonly message: string;
  /** Concrete instruction for whoever authored the file. Omitted when none applies. */
  readonly fix?: string;
  /** 1-based template line, for issues located in the template. */
  readonly line?: number;
  /** Defaults to `error` when absent, preserving pre-severity callers. */
  readonly severity?: IssueSeverity;
}

/** Mechanical verification outcome for one prompt file. */
export interface VerifyResult {
  readonly valid: boolean;
  readonly issues: ReadonlyArray<VerifyIssue>;
  /**
   * The `variables` list the template implies, as ready-to-paste JSON. Set
   * whenever coverage or ordering is wrong, so an author can replace the
   * field wholesale instead of guessing.
   */
  readonly expectedVariables?: string;
}

/**
 * The installed-skill store a `skills:` list is resolved against: the
 * workspace root searched plus the skill names it holds. Built by the caller
 * (which owns the IO), never by the pure verifier.
 */
export interface SkillResolution {
  /** Workspace root whose `.agents/skills` store was searched (the resolved `--dir`). */
  readonly root: string;
  /** Names of the skills installed in that store. */
  readonly names: ReadonlySet<string>;
}

/** Options for {@link verifyPrompt} and {@link verifyPromptFile}. */
export interface VerifyOptions {
  /** Installed skills to resolve `skills:` names against. Absent skips resolution. */
  readonly skills?: SkillResolution | undefined;
  /** Promote warnings (e.g. an unresolved skill) to fatal errors. */
  readonly strict?: boolean | undefined;
}

/** True when an issue fails verification; absent severity reads as `error`. */
const isError = (issue: VerifyIssue): boolean => (issue.severity ?? 'error') === 'error';

/** Number of findings that fail verification; absent severity reads as `error`. */
export const errorCount = (issues: ReadonlyArray<VerifyIssue>): number =>
  issues.filter(isError).length;

/** Number of advisory findings that never fail verification. */
export const warningCount = (issues: ReadonlyArray<VerifyIssue>): number =>
  issues.length - errorCount(issues);

/** A `VerifyResult` being filled in, so `expectedVariables` can stay absent. */
interface MutableVerifyResult {
  valid: boolean;
  issues: ReadonlyArray<VerifyIssue>;
  expectedVariables?: string;
}

/** A `VerifyIssue` being filled in, so `fix` and `line` can stay absent. */
interface MutableVerifyIssue {
  field: string;
  message: string;
  fix?: string;
  line?: number;
  severity?: IssueSeverity;
}

const verifyIssue = (field: string, message: string, fix?: string, line?: number): VerifyIssue => {
  const issue: MutableVerifyIssue = { field, message };

  if (fix !== undefined) issue.fix = fix;

  if (line !== undefined) issue.line = line;

  return issue;
};

/**
 * The `variables` list the template implies, as pretty JSON. Unindented —
 * {@link verifyReport} and the `fix` text apply whatever hanging indent their
 * output needs.
 */
const expectedJson = (names: readonly string[]): string =>
  Schema.encodeSync(Schema.fromJsonString(Schema.Json, { space: 2 }))(
    names.map((name) => ({ name, required: true })),
  );

/** Indent every line of a block by `pad` spaces, so a nested block lines up. */
const indentBlock = (block: string, pad: number): string => {
  const margin = ' '.repeat(pad);

  return block
    .split('\n')
    .map((line) => margin + line)
    .join('\n');
};

/**
 * Mechanically verify a prompt file against the prompt standard. Pure — no IO;
 * the caller supplies the raw file contents. Checks, in order:
 *
 * 1. valid JSON decoding to a `Prompt`
 * 2. a slug `name` matching the file name
 * 3. non-empty `description` and `template`
 * 4. the template parses and stays inside the allowed grammar
 * 5. every template variable is declared, in first-appearance order, once
 * 6. every declared variable is a legal flat name, and is actually used
 * 7. a variable is not both `required` and given a `default`
 *
 * @param name - prompt file name slug (without `.json`)
 * @param raw - raw prompt file contents
 * @param options - optional skill resolution and strict promotion
 * @returns the result; `valid` is true only with zero error issues
 */
export const verifyPromptFile = (
  name: string,
  raw: string,
  options: VerifyOptions = {},
): VerifyResult => {
  const decoded = Schema.decodeUnknownResult(FromJson)(raw);

  if (Result.isFailure(decoded)) {
    return {
      valid: false,
      issues: [
        verifyIssue(
          'json',
          'Not a valid prompt file.',
          'Write valid JSON with exactly the fields: name, description, template, variables, skills, model.',
        ),
      ],
    };
  }

  const prompt = decoded.success;

  // The file name is a property of the *file*, not of the decoded prompt, so
  // it is checked here and appended rather than duplicated in `verifyPrompt`.
  // Note the order: the names-match test comes first, so a mismatch is
  // appended even when everything else passed — which is the only case where
  // `result.valid` is still true here.
  const result = verifyPrompt(prompt, options);

  if (prompt.name === name) return result;

  const outcome: MutableVerifyResult = {
    // Recomputed, not spread: a mismatch is always a failure, so carrying
    // `result.valid` through would report `valid: true` alongside an issue.
    valid: false,
    issues: [
      ...result.issues,
      verifyIssue('name', `Must match the file name '${name}'.`, `Set "name" to "${name}".`),
    ],
  };

  if (result.expectedVariables !== undefined) {
    outcome.expectedVariables = result.expectedVariables;
  }

  return outcome;
};

/**
 * Every mechanical check on a decoded prompt, minus the file-name match.
 *
 * Split out from {@link verifyPromptFile} so `PromptExecute.execute` can apply
 * exactly the same rules to a prompt it already holds, with no file read. That
 * matters: `execute` used to check only the *template grammar*, so a template
 * referencing an undeclared variable — which the file verifier rejects — would
 * still render, substituting nothing, and the agent would dispatch a prompt
 * silently missing a value.
 * @param prompt - a decoded prompt
 * @param options - optional skill resolution and strict promotion
 * @returns the verification result
 */
export const verifyPrompt = (prompt: Prompt, options: VerifyOptions = {}): VerifyResult => {
  // `name` is unused: the slug check reads `prompt.name` directly, and the
  // file-name match belongs to `verifyPromptFile`.
  const issues: Array<VerifyIssue> = [];

  if (!isValidName(prompt.name))
    issues.push(
      verifyIssue(
        'name',
        'Must be lowercase alphanumeric groups joined by single hyphens.',
        `Rename to a kebab-case slug, e.g. '${slugify(prompt.name) || 'my-prompt'}'.`,
      ),
    );

  if (prompt.description.trim() === '')
    issues.push(
      verifyIssue(
        'description',
        'Required field is missing or empty.',
        'Write one line saying what the prompt does.',
      ),
    );

  if (prompt.template.trim() === '')
    issues.push(
      verifyIssue('template', 'Required field is missing or empty.', 'Write the prompt text.'),
    );

  // Template grammar. A syntax error makes the reference set unknowable, so
  // the coverage checks below are skipped and only the parse issue is reported.
  const analysis = TemplateEngine.inspect(prompt.template);

  for (const found of analysis.issues) {
    issues.push(verifyIssue('template', found.message, found.fix, found.line));
  }

  if (analysis.issues.some((found) => found.kind === 'syntax')) {
    return { valid: false, issues };
  }

  const implied = analysis.variables;
  const declared = prompt.variables;
  const seen = new Set<string>();
  /** First declaration position of each name, for condition-controller rules. */
  const declaredIndex = new Map<string, number>();
  declared.forEach((variable, index) => {
    if (!declaredIndex.has(variable.name)) declaredIndex.set(variable.name, index);
  });

  /** Every name used as a condition controller, for the guard rule. */
  const controllers = new Set(
    declared.flatMap((variable) => (variable.when === undefined ? [] : [variable.when.controller])),
  );

  /**
   * Whether the declared list still agrees with the template's implied list
   * (order aside). Set false by anything that makes the list itself wrong,
   * which is also the condition for offering the expected list back.
   */
  let listAgrees = true;

  for (const [index, variable] of declared.entries()) {
    if (seen.has(variable.name)) {
      issues.push(
        verifyIssue(
          'variables',
          `'${variable.name}' is listed more than once.`,
          'Keep exactly one entry per variable.',
        ),
      );
      listAgrees = false;
    }

    seen.add(variable.name);

    if (!TemplateEngine.isValidVariableName(variable.name)) {
      issues.push(
        verifyIssue(
          'variables',
          `'${variable.name}' is not a usable variable name.`,
          `Names must match [a-zA-Z_][a-zA-Z0-9_]*; use '${variable.name.replace(/[^a-zA-Z0-9_]/g, '_')}' and update the template to match.`,
        ),
      );
    }

    if (variable.required && variable.default !== '' && variable.type !== 'confirm') {
      issues.push(
        verifyIssue(
          'variables',
          `'${variable.name}' is required but also has a default, so it can never be blank.`,
          `Either drop "default" (the user must supply it) or set "required": false.`,
        ),
      );
    }

    const selectOptions = variable.options ?? [];

    if (variable.type === 'confirm') {
      // Preserved through decode on purpose: a confirm's only values are "yes"
      // and "", so these three fields contradict the kind. Diagnose each one
      // instead of erasing it and letting the save path drop it silently.
      if (selectOptions.length > 0) {
        issues.push(
          verifyIssue(
            'variables',
            `'${variable.name}' is a confirm but declares options.`,
            `Remove "options": a confirm's values are "yes" and "".`,
          ),
        );
      }

      if (variable.default !== '') {
        issues.push(
          verifyIssue(
            'variables',
            `'${variable.name}' is a confirm but has a default.`,
            `Remove "default": a confirm's values are "yes" and "".`,
          ),
        );
      }

      if (variable.required) {
        issues.push(
          verifyIssue(
            'variables',
            `'${variable.name}' is a confirm but is required.`,
            `Remove "required": a confirm's empty value is its "no" answer.`,
          ),
        );
      }
    }

    if (variable.type === 'select' && selectOptions.length === 0) {
      issues.push(
        verifyIssue(
          'variables',
          `'${variable.name}' is a select but declares no options.`,
          `Add "options" with at least one value.`,
        ),
      );
    }

    if (variable.type !== 'select' && variable.type !== 'confirm' && selectOptions.length > 0) {
      issues.push(
        verifyIssue(
          'variables',
          `'${variable.name}' declares options but is not a select.`,
          `Set "type": "select", or remove "options".`,
        ),
      );
    }

    if (new Set(selectOptions).size !== selectOptions.length) {
      issues.push(
        verifyIssue(
          'variables',
          `'${variable.name}' lists an option more than once.`,
          `Keep each option once.`,
        ),
      );
    }

    if (
      variable.default !== '' &&
      selectOptions.length > 0 &&
      !selectOptions.includes(variable.default)
    ) {
      issues.push(
        verifyIssue(
          'variables',
          `'${variable.name}' has a default that is not one of its options.`,
          `Use one of ${selectOptions.join(', ')}, or remove the default.`,
        ),
      );
    }

    const when = variable.when;

    if (when !== undefined) {
      const forms = (when.equals === undefined ? 0 : 1) + (when.truthy === undefined ? 0 : 1);

      if (forms !== 1) {
        issues.push(
          verifyIssue(
            'variables',
            `'${variable.name}' "when" must carry exactly one of "equals" or "truthy".`,
            forms === 2
              ? `when carries both 'equals' and 'truthy'; keep one form.`
              : `Add "equals" for a select controller, or "truthy": true for a confirm.`,
          ),
        );
      } else {
        const controllerIndex = declaredIndex.get(when.controller);
        const controller = controllerIndex === undefined ? undefined : declared[controllerIndex];

        if (controllerIndex === undefined || controller === undefined) {
          issues.push(
            verifyIssue(
              'variables',
              `when.controller '${when.controller}' is not a declared variable.`,
              `Declare '${when.controller}' earlier in "variables", or correct the controller name.`,
            ),
          );
        } else if (controllerIndex >= index) {
          issues.push(
            verifyIssue(
              'variables',
              `'${when.controller}' must be declared before '${variable.name}'.`,
              `Move '${when.controller}' above '${variable.name}' in "variables".`,
            ),
          );
        } else {
          // Widened so the `confirm` arm stays checkable even before that kind
          // is a first-class member of `Variable.type`.
          const controllerType: string = controller.type;

          if (controllerType !== 'select' && controllerType !== 'confirm') {
            issues.push(
              verifyIssue(
                'variables',
                `when.controller '${when.controller}' has type ${controllerType}.`,
                `Use a "select" or "confirm" controller.`,
              ),
            );
          } else if (
            (when.equals !== undefined && controllerType !== 'select') ||
            (when.truthy !== undefined && controllerType !== 'confirm')
          ) {
            issues.push(
              verifyIssue(
                'variables',
                `truthy requires confirm; equals requires select.`,
                `Switch the form to match the controller's kind, or change the controller's type.`,
              ),
            );
          } else if (
            when.equals !== undefined &&
            !(controller.options ?? []).includes(when.equals)
          ) {
            issues.push(
              verifyIssue(
                'variables',
                `'${when.equals}' is not an option of '${when.controller}'.`,
                `Add '${when.equals}' to '${when.controller}' options, or use an offered value.`,
              ),
            );
          }
        }
      }
    }
  }

  for (const referenced of implied) {
    if (!seen.has(referenced)) {
      issues.push(
        verifyIssue(
          'variables',
          `Template uses '${referenced}' but it is not listed in 'variables'.`,
          `Add it, or remove the reference from the template.`,
        ),
      );
      listAgrees = false;
    }
  }

  for (const variable of declared) {
    if (!implied.includes(variable.name)) {
      issues.push(
        variable.when === undefined
          ? verifyIssue(
              'variables',
              `'${variable.name}' is listed in 'variables' but not used in the template.`,
              `Use it in the template, or remove it from 'variables'.`,
            )
          : verifyIssue(
              'variables',
              `conditional '${variable.name}' never appears in the template.`,
              `Guard it with {{#if ${variable.name}}}, use it, or remove "when".`,
            ),
      );
      listAgrees = false;
    }
  }

  // A select's "no" is a non-empty string, so a guard on a controller with no
  // condition of its own is always true and renders the branch that should have
  // been hidden. A controller that is itself conditional must be guarded,
  // though: its branch has to disappear when its own `when` is false.
  for (const guarded of analysis.conditionals) {
    if (!controllers.has(guarded)) continue;
    const guardedVariable = declared.find((variable) => variable.name === guarded);

    if (guardedVariable?.when !== undefined) continue;
    issues.push(
      verifyIssue(
        'variables',
        `{{#if ${guarded}}} guards controller '${guarded}'.`,
        `Guard the conditional variable instead; a select's "no" is non-empty.`,
      ),
    );
  }

  if (listAgrees && declared.some((variable, index) => variable.name !== implied[index])) {
    issues.push(
      verifyIssue(
        'variables',
        `'variables' must be in first-appearance order.`,
        'Reorder it to match the template — the exact list is at the end of this report.',
      ),
    );
    listAgrees = false;
  }

  // Resolve declared skills against the caller-supplied store, if any. An
  // unresolved name is a warning by default so a skill that only exists in
  // the author's checkout does not red-out CI; `strict` promotes it.
  const skills = options.skills;

  if (skills !== undefined) {
    const severity: IssueSeverity = options.strict === true ? 'error' : 'warning';

    for (const skill of prompt.skills) {
      if (skills.names.has(skill)) continue;
      issues.push({
        field: 'skills',
        message: `Skill '${skill}' is not installed under ${skills.root}/.agents/skills/.`,
        fix: `Install the skill under ${skills.root}/.agents/skills/, or remove '${skill}' from "skills".`,
        severity,
      });
    }
  }

  // `expectedVariables` is only useful when the template's implied list is
  // what the author should adopt, so it rides on the same flag as the
  // coverage checks.
  const outcome: MutableVerifyResult = { valid: !issues.some(isError), issues };

  if (!listAgrees) outcome.expectedVariables = expectedJson(implied);

  return outcome;
};

/**
 * One generic verify status line for the detail-menu info panel.
 * @param result - result from {@link verifyPromptFile}
 * @returns one status line for the panel
 */
export const verifyInfoLine = (result: VerifyResult): string => {
  const errors = errorCount(result.issues);
  const warnings = warningCount(result.issues);

  if (errors === 0)
    return warnings === 0
      ? '✓ verified'
      : `✓ verified — ${warnings} warning${warnings === 1 ? '' : 's'}`;
  const warningClause = warnings === 0 ? '' : ` · ${warnings} warning${warnings === 1 ? '' : 's'}`;

  return `✗ not verified — ${errors} issue${errors === 1 ? '' : 's'}${warningClause}`;
};

/**
 * The full verification report, written for an agent to act on: the status,
 * every issue with its `Fix:` line, and — when the variable list is wrong —
 * the exact JSON to paste, once, in a trailing block. `/mf-prompts verify`
 * returns this on failure.
 * @param name - prompt name under verification
 * @param result - result from {@link verifyPromptFile}
 * @returns a multi-line report
 */
export const verifyReport = (name: string, result: VerifyResult): string => {
  if (result.issues.length === 0) return `✓ '${name}' matches the standard format.`;
  const errors = errorCount(result.issues);
  const warnings = warningCount(result.issues);
  const warningClause = warnings === 0 ? '' : ` · ${warnings} warning${warnings === 1 ? '' : 's'}`;

  const lines =
    errors === 0
      ? [
          `✓ '${name}' matches the standard format — ${warnings} warning${warnings === 1 ? '' : 's'}.`,
          '',
        ]
      : [
          `✗ '${name}' has ${errors} issue${errors === 1 ? '' : 's'}${warningClause}. Fix each one and run verify again.`,
          '',
        ];

  result.issues.forEach((found, index) => {
    const where = found.line === undefined ? '' : ` (line ${found.line})`;
    lines.push(`${index + 1}. [${found.field}] ${found.message}${where}`);

    if (found.fix !== undefined) lines.push(`   Fix: ${found.fix}`);
  });

  if (result.expectedVariables !== undefined) {
    lines.push(
      '',
      'The template references these variables, in this order:',
      indentBlock(result.expectedVariables, 2),
    );
  }

  return lines.join('\n');
};

/**
 * The rules a prompt author must follow, as one string. Single source of truth
 * for the create/modify agent pre-prompts; the skills restate it in prose.
 * @returns the authoring rules
 */
export const authoringRules = (): string => `The file is valid JSON (double quotes, no comments, no
trailing commas) with exactly these fields:

- name: kebab-case file slug, equal to the file name
- description: one non-empty line saying what the prompt does
- template: the prompt text
- variables: the template's variables, in first-appearance order
- skills: skill names the run loads (empty when none)
- model: preferred model as provider/model-id, or "" when unset

Template syntax — Handlebars, restricted to these constructs only:

  {{name}}                substitute the variable's value
  {{! note }}             comment, not rendered
  {{#if name}}…{{/if}}    include the block when the value is non-empty
  {{#unless name}}…{{/unless}}
  {{else}}                alternative branch of the enclosing if/unless
  {{else if name}}        chained branch
  {{~ … ~}}               strip surrounding whitespace and newlines

Nothing else is accepted. No {{#each}}, no {{#with}}, no helper calls, no
subexpressions like {{#if (eq a b)}}, no dotted paths like {{user.name}}, no
data variables like {{@index}}, no partials. A prompt variable is a single
flat string, so a nested or list-shaped construct has no value to receive.

Each entry in 'variables' is either a bare name (meaning: required, no
default) or an object:

  { "name": "scope", "label": "Scope", "description": "What to limit to",
    "type": "text" | "textarea" | "select" | "confirm",
    "required": true | false, "default": "…" }

Omit any field to take its default: label = name, description = "", type =
"text", required = true, default = "". Omit fields that hold their default —
an entry that is only required and unlabelled should be just { "name": "…" }.

A "select" adds "options": a non-empty list of strings; its value is one of
those options or "". A "confirm" is a boolean question: it has no "options",
"default", or "required", and its value is "yes" when checked and "" when not.

  { "name": "flag", "label": "Use a worktree?", "type": "confirm" }

A variable may also declare visibility. The optional "when" field is the
condition form of the variable, a discriminated union with exactly one member
and no other keys:

  { "controller": "isolated", "equals": "yes" }   // controller type "select"
  { "controller": "flag", "truthy": true }        // controller type "confirm"

"controller" must name an earlier variable in "variables" — declaration order
is the only order the renderer walks, so a later controller is refused. A
select controller is compared with "equals" against one of its own "options";
a confirm controller is compared with "truthy": true. A variable with no
"when" is always visible. Never point "when" at a text or textarea variable,
at a later variable, or at a value the controller does not offer — the
verifier rejects each of those.

Visibility drives the template. A hidden variable resolves to empty, so its
{{#if}} takes {{else}}: put the hidden branch's fallback in the else branch.
Guard the conditional child, never the controller — for an "origin" that has
"when", write {{#if origin}}, not {{#if isolated}}. A select's "no" is a
non-empty string, so a guard on the controller is always true and renders the
branch that should have been hidden. Omit "default" on a conditional variable
so flipping the controller back cannot surface a stale prefill. A conditional
is "required" only when it must be answered while it is visible.

One conditional pair, with its guard:

  { "name": "isolated", "label": "Isolated branch?", "type": "select",
    "options": ["yes", "no"], "required": true },
  { "name": "origin", "label": "Origin", "type": "select",
    "options": ["current", "main", "other"],
    "when": { "controller": "isolated", "equals": "yes" } }

  {{#if origin}}Branch from {{origin}}.
  {{else}}Use the current checkout.{{/if}}

How 'required', 'default', and {{#if}} interact — the one rule that matters:

  A conditional tests the variable's effective value: what the user supplied,
  or the variable's "default" when the user left the field blank, or empty
  when there is neither.

So for "if the user gave me a scope, use it, otherwise do the default thing",
declare the variable as { "name": "scope", "required": false } with no
"default" and write the fallback in {{else}}:

  {{#if scope}}Some text this is the scope: {{scope}}
  {{else}}Use the git to determine the unstaged changes to include.{{/if}}

Leaving "scope" blank is what makes the {{else}} branch run. Conversely, a
variable WITH a non-empty "default" is truthy by default, so only guard it
with {{#if}} if you want that default suppressed when the field is left
blank. Never mark a variable "required": true and give it a "default" — a
required variable with a default can never be blank, and the verifier rejects
it.`;

/** Current prompt-store segments under a workspace root. */
export const STORE_SEGMENTS = ['.agents', '@montflow', 'prompts'] as const;

/** Retired prompt-store segments; read-only fallback until `doctor` migrates. */
export const LEGACY_STORE_SEGMENTS = ['.agents', '@montflow', 'pi-prompts'] as const;
