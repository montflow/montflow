import { Effect, FileSystem, Path, Schema } from 'effect';
import * as PromptExecute from '../../modules/prompt-execute/index.js';
import { PromptStore } from '../../services/index.js';
import * as Engines from './engines.apps.module.js';
import * as Doctor from '../doctor/index.js';
import * as Prompts from '../../modules/prompts/index.js';

/**
 * The `/mf-prompts` slash-command front end: a hand-rolled parser over the
 * same engines the `mf-prompts` binary uses.
 *
 * A bespoke parser rather than `effect/cli` for one reason — an OpenCode
 * slash command receives a single argument *string*, not an argv array, so the
 * bin's `Command` tree cannot be reused here. Everything below the parser is
 * shared; only the tokenizing differs, which is exactly the seam worth
 * isolating.
 */

/**
 * Slash-command name.
 *
 * `mf-prompts` — the same name as the binary, because it is the same command.
 * A session runs the headless CLI; the interactive menu is
 * `/mf-prompts`. Splitting them the other way round (CLI as
 * `mf-prompts-cli`) put a suffix on the thing people actually reach for and
 * left the menu holding the plain name.
 */
export const COMMAND_NAME = 'mf-prompts';

/** Help text shown for the command and the `help` action. */
export const COMMAND_DESCRIPTION =
  'Run the prompts CLI headlessly: doctor, list [--status valid|invalid], inspect, execute, show, verify [<name>|--all] [--strict], render, create, modify, or delete a prompt. Store operations accept --dir to target a workspace root other than the working directory. Type /mf-prompts with no arguments to open the picker.';

/** Usage line notified by the `help` action. */
export const USAGE =
  '/mf-prompts doctor [--check] | list [--status valid|invalid] | inspect <name> [key=value ...] | execute <name> --model p/m [key=value ...] | show <name> | verify [<name>|--all] [--strict] [--dir path] | render <name> [key=value ...] | create <name> --template "text" [--description d] [--model p/m] [--skills a,b] [--variable name[:flags]] [--dir path] | modify <name> [--template "text" ...] [--dir path] | delete <name> | help';

/** Flags `execute` and `doctor` understand. Anything else is usage. */
const KNOWN_RUN_FLAGS: ReadonlySet<string> = new Set(['model', 'check']);

/** Flags `list` understands. Anything else is usage. */
const KNOWN_LIST_FLAGS: ReadonlySet<string> = new Set(['status']);

/** Flags `create` and `modify` understand. Anything else is usage. */
const KNOWN_EDIT_FLAGS: ReadonlySet<string> = new Set([
  'template',
  'description',
  'model',
  'skills',
  'variable',
  'dir',
]);

/** Parsed `/mf-prompts` invocation. Never prompts — gaps fail. */
const CliActionSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('Help') }),
  Schema.Struct({ kind: Schema.Literal('Doctor'), check: Schema.Boolean }),
  Schema.Struct({ kind: Schema.Literal('List'), status: Schema.UndefinedOr(Schema.String) }),
  Schema.Struct({
    kind: Schema.Literal('Inspect'),
    name: Schema.String,
    values: Schema.Record(Schema.String, Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal('Execute'),
    name: Schema.String,
    model: Schema.UndefinedOr(Schema.String),
    values: Schema.Record(Schema.String, Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literal('Show'), name: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal('Verify'),
    name: Schema.UndefinedOr(Schema.String),
    all: Schema.Boolean,
    strict: Schema.Boolean,
    dir: Schema.UndefinedOr(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal('Render'),
    name: Schema.String,
    values: Schema.Record(Schema.String, Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal('Create'),
    name: Schema.String,
    template: Schema.String,
    description: Schema.UndefinedOr(Schema.String),
    model: Schema.UndefinedOr(Schema.String),
    skills: Schema.UndefinedOr(Schema.Array(Schema.String)),
    variables: Schema.UndefinedOr(Schema.Array(Schema.String)),
    dir: Schema.UndefinedOr(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal('Modify'),
    name: Schema.String,
    template: Schema.UndefinedOr(Schema.String),
    description: Schema.UndefinedOr(Schema.String),
    model: Schema.UndefinedOr(Schema.String),
    skills: Schema.UndefinedOr(Schema.Array(Schema.String)),
    variables: Schema.UndefinedOr(Schema.Array(Schema.String)),
    dir: Schema.UndefinedOr(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal('Delete'),
    name: Schema.String,
    dir: Schema.UndefinedOr(Schema.String),
  }),
]).pipe(Schema.toTaggedUnion('kind'));

export type CliAction = typeof CliActionSchema.Type;

/** Token split: bare positionals plus `--flag value` / `--flag=value` pairs. */
interface SplitTokens {
  readonly positionals: readonly string[];
  readonly flags: Record<string, string>;
  readonly unknown: readonly string[];
}

/**
 * Split raw tokens into positionals and flags, rejecting flags outside `known`.
 * @param tokens - tokens to split
 * @param known - the only flags this action accepts
 * @returns the split, with any unrecognised flag names collected
 */
const splitTokens = (tokens: readonly string[], known: ReadonlySet<string>): SplitTokens => {
  const positionals: string[] = [];
  const pairs: Array<[string, string]> = [];
  const unknown: string[] = [];

  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index] ?? '';

    if (!token.startsWith('--')) {
      positionals.push(token);
      continue;
    }

    const body = token.slice(2);
    const equals = body.indexOf('=');

    if (equals > 0) {
      pairs.push([body.slice(0, equals), body.slice(equals + 1)]);
      continue;
    }

    const next = tokens[index + 1];

    if (next !== undefined && !next.startsWith('--')) {
      pairs.push([body, next]);
      index++;
    } else {
      pairs.push([body, '']);
    }
  }

  const flags = Object.fromEntries(pairs);

  for (const key of Object.keys(flags)) {
    if (!known.has(key)) unknown.push(`--${key}`);
  }

  return { positionals, flags, unknown };
};

const one = (value: string | undefined): string | undefined =>
  value === undefined || value === '' ? undefined : value;

const csv = (value: string | undefined): readonly string[] | undefined => {
  if (value === undefined || value === '') return undefined;

  const parts = value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');

  return parts.length > 0 ? parts : undefined;
};

/**
 * Split args on whitespace, keeping `"quoted spans"` together.
 * @param args - raw slash-command args
 * @returns token list
 */
export const tokenize = (args: string): readonly string[] => {
  const tokens: string[] = [];

  for (const match of args.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/gu)) {
    const token = match[1] ?? match[2] ?? match[3] ?? '';

    if (token !== '') tokens.push(token);
  }

  return tokens;
};

/**
 * Parse raw slash-command args into a {@link CliAction}. Malformed input is
 * `Help` — the usage line names every supported flag.
 * @param args - raw slash-command args
 * @returns the parsed action
 */
export const parseCliArgs = (args: string): CliAction => {
  const tokens = tokenize(args);
  const head = tokens[0];

  if (head === undefined) return { kind: 'Help' };

  switch (head) {
    case 'doctor': {
      const split = splitTokens(tokens.slice(1), KNOWN_RUN_FLAGS);

      if (split.unknown.length > 0) return { kind: 'Help' };

      return { kind: 'Doctor', check: split.flags['check'] !== undefined };
    }

    case 'list': {
      const split = splitTokens(tokens.slice(1), KNOWN_LIST_FLAGS);

      if (split.unknown.length > 0) return { kind: 'Help' };

      return { kind: 'List', status: one(split.flags['status']) };
    }

    case 'inspect':
      return tokens[1] === undefined
        ? { kind: 'Help' }
        : { kind: 'Inspect', name: tokens[1], values: Engines.keyValues(tokens.slice(2)) };
    case 'execute': {
      if (tokens[1] === undefined) return { kind: 'Help' };
      const split = splitTokens(tokens.slice(2), KNOWN_RUN_FLAGS);

      if (split.unknown.length > 0) return { kind: 'Help' };

      return {
        kind: 'Execute',
        name: tokens[1],
        model: one(split.flags['model']),
        values: Engines.keyValues(split.positionals),
      };
    }

    case 'show':
      return tokens[1] === undefined ? { kind: 'Help' } : { kind: 'Show', name: tokens[1] };
    case 'verify': {
      const strict = tokens.includes('--strict');

      const split = splitTokens(
        tokens.slice(1).filter((token) => token !== '--strict'),
        new Set(['all', 'dir']),
      );

      if (split.unknown.length > 0) return { kind: 'Help' };
      const name = split.positionals[0];

      return {
        kind: 'Verify',
        name,
        all: split.flags['all'] !== undefined || name === undefined,
        strict,
        dir: one(split.flags['dir']),
      };
    }

    case 'render':
      return tokens[1] === undefined
        ? { kind: 'Help' }
        : { kind: 'Render', name: tokens[1], values: Engines.keyValues(tokens.slice(2)) };
    case 'delete': {
      if (tokens[1] === undefined) return { kind: 'Help' };
      const split = splitTokens(tokens.slice(2), KNOWN_EDIT_FLAGS);

      if (split.unknown.length > 0) return { kind: 'Help' };

      return { kind: 'Delete', name: tokens[1], dir: one(split.flags['dir']) };
    }

    case 'create':
    case 'modify': {
      const split = splitTokens(tokens.slice(1), KNOWN_EDIT_FLAGS);
      const name = split.positionals[0];

      if (name === undefined || split.unknown.length > 0) return { kind: 'Help' };

      const shared = {
        name,
        description: one(split.flags['description']),
        model: one(split.flags['model']),
        skills: csv(split.flags['skills']),
        variables: csv(split.flags['variable']),
        dir: one(split.flags['dir']),
      };

      return head === 'create'
        ? { kind: 'Create', template: one(split.flags['template']) ?? '', ...shared }
        : { kind: 'Modify', template: one(split.flags['template']), ...shared };
    }

    case 'help':
    case '--help':
    case '-h':
      return { kind: 'Help' };
    default:
      return { kind: 'Help' };
  }
};

/**
 * Notification text for the slash front end. A slash command receives one
 * argument string and notifies plain text, so it does not use the `mf` output
 * contract; these are its own small formatters over the shared engine results.
 */
const Text = {
  list: (entries: ReadonlyArray<Engines.PromptListEntry>, status: string | undefined): string => {
    if (entries.length === 0) {
      return status === undefined
        ? 'No prompts yet. Create one with: /mf-prompts create <name> --template "…"'
        : `No prompts with status '${status}'.`;
    }

    return entries
      .map(({ prompt, warningCount }) =>
        warningCount === 0
          ? prompt.name
          : `${prompt.name} (${warningCount} warning${warningCount === 1 ? '' : 's'})`,
      )
      .join('\n');
  },
  show: (prompt: Prompts.Prompt): string =>
    prompt.template === '' ? `(prompt '${prompt.name}' has an empty template)` : prompt.template,
  verifyAll: (report: Engines.VerifyAllReport): string => {
    const lines: Array<string> = [];

    for (const entry of report.entries) {
      if (entry.result.valid && entry.result.issues.length === 0) continue;
      lines.push(`${entry.name}: ${Prompts.verifyInfoLine(entry.result)}`);

      for (const found of entry.result.issues) lines.push(`  ${found.field}: ${found.message}`);
    }

    if (report.entries.length === 0) lines.push('No prompts yet.');
    const prompts = report.entries.length;
    lines.push(
      `${prompts} prompt${prompts === 1 ? '' : 's'} \u00b7 ${report.issueCount} issue${report.issueCount === 1 ? '' : 's'} \u00b7 ${report.warningCount} warning${report.warningCount === 1 ? '' : 's'}`,
    );

    return lines.join('\n');
  },
  created: (prompt: Prompts.Prompt): string =>
    `Created prompt '${prompt.name}' (${prompt.variables.length} variable(s)).`,
  saved: (prompt: Prompts.Prompt): string =>
    `Saved prompt '${prompt.name}' (${prompt.variables.length} variable(s)).`,
  deleted: (name: string): string => `Deleted prompt '${name}'.`,
};

/** Notify-only UI: the surface a slash command may use. */
export type CliUi = {
  readonly notify: (message: string, type?: 'info' | 'warning' | 'error') => void;
};

/**
 * Run one parsed args string end to end: parse, load, execute, render, notify.
 * Never opens a dialog — a missing input fails with a message an agent can act
 * on, which is the whole point of a headless surface.
 * @param args - raw slash-command args
 * @param ui - notify-only surface
 * @param cwd - project working directory
 * @param execute - port that runs an agent on a resolved execution
 * @returns Effect completing once done, failing with a displayable message
 */
export const run = (
  args: string,
  ui: CliUi,
  cwd: string,
  execute: PromptExecute.PromptExecutor,
): Effect.Effect<void, string, PromptStore.PromptStore | FileSystem.FileSystem | Path.Path> => {
  const action = parseCliArgs(args);
  const say = (text: string): Effect.Effect<void> => Effect.sync(() => ui.notify(text, 'info'));

  return Effect.gen(function* () {
    switch (action.kind) {
      case 'Help':
        return yield* say(USAGE);
      case 'Doctor': {
        const result = yield* Engines.doctor(cwd, action.check);
        yield* say(Doctor.doctorMessage(result));

        if (!result.healthy) {
          return yield* Effect.fail(Doctor.doctorGateMessage(result, '/mf-prompts doctor'));
        }

        return;
      }

      case 'List': {
        const status = yield* Engines.resolveListStatus(action.status);
        const prompts = yield* Engines.list({ cwd }, { status });

        return yield* say(Text.list(prompts, action.status));
      }

      case 'Inspect': {
        const found = yield* Engines.inspect({ cwd }, action.name, action.values);

        return yield* say(PromptExecute.table(found.summary));
      }

      case 'Execute': {
        const resolved = yield* Engines.plan(
          {
            cwd,
            model: action.model,
            values: action.values,
            invocation: '/mf-prompts execute',
          },
          action.name,
        );

        if (!resolved.ok) return yield* Effect.fail(resolved.message);

        const reply = yield* execute({
          cwd,
          name: action.name,
          model: resolved.model,
          text: resolved.text,
          skills: resolved.skills,
        });

        return yield* say(reply);
      }

      case 'Show': {
        const prompt = yield* Engines.load({ cwd }, action.name);

        return yield* say(Text.show(prompt));
      }

      case 'Verify': {
        if (action.all || action.name === undefined) {
          const report = yield* Engines.verifyAll(
            { cwd: action.dir ?? cwd },
            { strict: action.strict },
          );

          yield* say(Text.verifyAll(report));

          if (report.entries.some((entry) => !entry.result.valid)) {
            return yield* Effect.fail(`verification failed:\n${Text.verifyAll(report)}`);
          }

          return;
        }

        const result = yield* Engines.verify({ cwd: action.dir ?? cwd }, action.name, {
          strict: action.strict,
        });

        yield* say(Prompts.verifyReport(action.name, result));

        if (!result.valid) {
          return yield* Effect.fail(
            `'${action.name}' failed verification:\n${Prompts.verifyReport(action.name, result)}`,
          );
        }

        return;
      }

      case 'Create': {
        const prompt = yield* Engines.create({
          cwd: action.dir ?? cwd,
          name: action.name,
          template: action.template,
          description: action.description,
          model: action.model,
          skills: action.skills,
          variables: action.variables,
        });

        return yield* say(Text.created(prompt));
      }

      case 'Modify': {
        const prompt = yield* Engines.modify({
          cwd: action.dir ?? cwd,
          name: action.name,
          template: action.template,
          description: action.description,
          model: action.model,
          skills: action.skills,
          variables: action.variables,
        });

        return yield* say(Text.saved(prompt));
      }

      case 'Render':
        return yield* say(yield* Engines.render({ cwd }, action.name, action.values));
      case 'Delete': {
        yield* Engines.remove({ cwd: action.dir ?? cwd }, action.name);

        return yield* say(Text.deleted(action.name));
      }
    }
  });
};
