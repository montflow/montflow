import { Effect, FileSystem, Path, Schema } from 'effect';
import * as Profiles from '../../modules/profiles/index.js';
import { ProfileStore } from '../../services/index.js';
import * as Interactive from '../interactive/index.js';
import {
  LIST_STATUSES,
  create,
  doctor,
  filterByStatus,
  list,
  modify,
  profileDocument,
  remove,
  resolveListStatus,
  show,
  verifyAll,
  type ProfileFields,
  type ProfileListEntry,
} from './engines.apps.module.js';

export { LIST_STATUSES, resolveListStatus };

/**
 * The `/mf-profiles-cli` slash front end: a hand-rolled parser over the same
 * engines the `mf-profiles` binary uses.
 *
 * A bespoke parser rather than `effect/cli` because an OpenCode slash command
 * receives a single argument *string*, not an argv array, so the bin's
 * `Command` tree cannot be reused here. Everything below the parser is shared.
 */

/** Slash-command name (invoke as `/mf-profiles-cli`). */
export const COMMAND_NAME = 'mf-profiles-cli';

/** Help text shown for the command and the `help` action. */
export const COMMAND_DESCRIPTION =
  'Manage agent profiles non-interactively: list [--status valid|invalid], show, verify, doctor [--check], create, modify, or delete a profile.';

/** Usage line notified by the `help` action. */
export const USAGE =
  '/mf-profiles-cli list [--status valid|invalid] | show <name> | verify [<name>...] [--strict] | doctor [--check] [--dir path] | create <name> --description "text" [--model p/m] [--skills a,b] [--instructions "text"] [--checklist "item 1; item 2"] | modify <name> [--description ...] [--model ...] [--skills ...] [--instructions ...] [--checklist ...] | delete <name> | help';

/** The slash command notifies plain sentences; the `mf profiles` binary prints records instead. */
const listText = (entries: ReadonlyArray<ProfileListEntry>): string =>
  entries.length === 0
    ? 'No profiles yet — create one with `/mf-profiles create <name>`.'
    : entries
        .map(({ profile, warningCount }) => {
          const marker =
            warningCount === 0 ? '' : ` (${warningCount} warning${warningCount === 1 ? '' : 's'})`;

          return `• ${profile.name} — ${profile.description}${marker}`;
        })
        .join('\n');

const verifyText = (name: string, result: Profiles.VerifyResult): string => {
  if (result.issues.length === 0) return `✓ '${name}' matches the standard format.`;
  const errors = Profiles.errorCount(result.issues);
  const warnings = Profiles.warningCount(result.issues);
  const warningClause = warnings === 0 ? '' : ` · ${warnings} warning${warnings === 1 ? '' : 's'}`;

  const header = result.valid
    ? `✓ '${name}' matches the standard format — ${warnings} warning${warnings === 1 ? '' : 's'}:`
    : `✗ '${name}' has ${errors} issue${errors === 1 ? '' : 's'}${warningClause}:`;

  return `${header}\n${result.issues.map((found) => `• [${found.field}] ${found.message}`).join('\n')}`;
};

const savedText = (profile: Profiles.Profile): string => `Saved profile '${profile.name}'.`;

/** Fields for `create` / `modify`, re-exported under the historical name. */
export type CliFields = ProfileFields;

/** Parsed `/mf-profiles-cli` invocation. Never prompts — gaps fail. */
const ProfileFieldsSchema = Schema.Struct({
  description: Schema.UndefinedOr(Schema.String),
  model: Schema.UndefinedOr(Schema.String),
  skills: Schema.UndefinedOr(Schema.Array(Schema.String)),
  instructions: Schema.UndefinedOr(Schema.String),
  checklist: Schema.UndefinedOr(Schema.Array(Schema.String)),
});

const CliActionSchema = Schema.Union([
  Schema.Struct({ kind: Schema.Literal('Help') }),
  Schema.Struct({ kind: Schema.Literal('List'), status: Schema.UndefinedOr(Schema.String) }),
  Schema.Struct({ kind: Schema.Literal('Show'), name: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal('Verify'),
    names: Schema.Array(Schema.String),
    strict: Schema.Boolean,
  }),
  Schema.Struct({
    kind: Schema.Literal('Doctor'),
    check: Schema.Boolean,
    dir: Schema.UndefinedOr(Schema.String),
  }),
  Schema.Struct({
    kind: Schema.Literal('Create'),
    name: Schema.String,
    fields: ProfileFieldsSchema,
  }),
  Schema.Struct({
    kind: Schema.Literal('Modify'),
    name: Schema.String,
    fields: ProfileFieldsSchema,
  }),
  Schema.Struct({ kind: Schema.Literal('Delete'), name: Schema.String }),
]).pipe(Schema.toTaggedUnion('kind'));

export type CliAction = typeof CliActionSchema.Type;

/** Flags this CLI understands on `create` / `modify`. Anything else is usage. */
const KNOWN_FLAGS: ReadonlySet<string> = new Set([
  'description',
  'model',
  'skills',
  'instructions',
  'checklist',
]);

/** Flags `list` understands. Anything else is usage. */
const KNOWN_LIST_FLAGS: ReadonlySet<string> = new Set(['status']);

/** Flags `doctor` understands. Anything else is usage. */
const KNOWN_DOCTOR_FLAGS: ReadonlySet<string> = new Set(['check', 'dir']);

/** Token split: bare positionals plus `--flag value` / `--flag=value` pairs. */
interface SplitTokens {
  readonly positionals: readonly string[];
  readonly flags: Record<string, string>;
  readonly unknown: readonly string[];
}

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

/** Comma-separated skill names. Blank or absent reads as undefined. */
const csv = (value: string | undefined): readonly string[] | undefined => {
  if (value === undefined || value === '') return undefined;

  const parts = value
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part !== '');

  return parts.length > 0 ? parts : undefined;
};

/**
 * Semicolon-separated checklist items. Semicolons (not commas) split so
 * items can carry commas. Blank or absent reads as undefined.
 * @param value - raw `--checklist` value
 * @returns non-blank items, if any
 */
const checklistOf = (value: string | undefined): readonly string[] | undefined => {
  if (value === undefined || value === '') return undefined;

  const parts = value
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part !== '');

  return parts.length > 0 ? parts : undefined;
};

const fieldsOf = (split: SplitTokens): ProfileFields => ({
  description: one(split.flags['description']),
  model: one(split.flags['model']),
  skills: csv(split.flags['skills']),
  instructions: one(split.flags['instructions']),
  checklist: checklistOf(split.flags['checklist']),
});

/**
 * Parse raw slash-command args into a {@link CliAction}. Malformed input is
 * `Help` — the usage line names every supported flag.
 * @param args - raw slash-command args
 * @returns the parsed action
 */
export const parseCliArgs = (args: string): CliAction => {
  const tokens = Interactive.tokenize(args);
  const head = tokens[0];

  if (head === undefined) return { kind: 'Help' };

  switch (head) {
    case 'list': {
      const split = splitTokens(tokens.slice(1), KNOWN_LIST_FLAGS);

      if (split.unknown.length > 0) return { kind: 'Help' };

      return { kind: 'List', status: one(split.flags['status']) };
    }

    case 'show':
      return tokens[1] === undefined ? { kind: 'Help' } : { kind: 'Show', name: tokens[1] };
    case 'verify': {
      const strict = tokens.includes('--strict');

      const split = splitTokens(
        tokens.slice(1).filter((token) => token !== '--strict'),
        new Set(),
      );

      if (split.unknown.length > 0) return { kind: 'Help' };

      return {
        kind: 'Verify',
        names: split.positionals.filter((token) => token !== ''),
        strict,
      };
    }

    case 'doctor': {
      const split = splitTokens(tokens.slice(1), KNOWN_DOCTOR_FLAGS);

      if (split.unknown.length > 0 || split.positionals.length > 0) return { kind: 'Help' };

      return {
        kind: 'Doctor',
        check: split.flags['check'] !== undefined,
        dir: one(split.flags['dir']),
      };
    }

    case 'delete':
      return tokens[1] === undefined ? { kind: 'Help' } : { kind: 'Delete', name: tokens[1] };
    case 'create':
    case 'modify': {
      const split = splitTokens(tokens.slice(1), KNOWN_FLAGS);
      const name = split.positionals[0];

      if (name === undefined || split.unknown.length > 0) return { kind: 'Help' };

      return { kind: head === 'create' ? 'Create' : 'Modify', name, fields: fieldsOf(split) };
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
 * Run one parsed args string end to end: parse, load, execute, save, notify.
 * Never opens a dialog — missing input fails with a message. No agentic
 * workflows: every field comes from flags, so agents and scripts can
 * drive it mechanically.
 * @param args - raw slash-command args
 * @param ui - OpenCode ui surface (notify only; dialogs never called)
 * @param cwd - workspace root owning the profiles and skills stores
 * @returns Effect completing once done, failing with displayable message
 */
export const run = (
  args: string,
  ui: Interactive.InteractiveUi,
  cwd: string,
): Effect.Effect<void, string, ProfileStore.ProfileStore | FileSystem.FileSystem | Path.Path> => {
  const action = parseCliArgs(args);
  const say = (text: string): Effect.Effect<void> => Effect.sync(() => ui.notify(text, 'info'));

  return Effect.gen(function* () {
    switch (action.kind) {
      case 'Help':
        return yield* say(USAGE);
      case 'List': {
        const status = yield* resolveListStatus(action.status);
        const profiles = yield* list(cwd);

        const shown =
          status === undefined
            ? profiles.map((profile) => ({ profile, warningCount: 0 }))
            : yield* filterByStatus(cwd, profiles, status);

        if (shown.length === 0 && status !== undefined) {
          return yield* say(`No profiles with status '${status}'.`);
        }

        return yield* say(listText(shown));
      }

      case 'Show': {
        const profile = yield* show(cwd, action.name);

        return yield* say(profileDocument(profile));
      }

      case 'Verify': {
        const report = yield* verifyAll(cwd, action.names.length > 0 ? action.names : undefined, {
          strict: action.strict,
        });

        for (const entry of report.entries) {
          yield* say(verifyText(entry.name, entry.result));
        }

        for (const warning of report.warnings) {
          yield* Effect.sync(() => ui.notify(`! ${warning}`, 'warning'));
        }

        const failed = report.entries.filter((entry) => !entry.result.valid);

        if (failed.length > 0) {
          return yield* Effect.fail(
            `Verification failed: ${failed
              .flatMap((entry) =>
                entry.result.issues.map(
                  (found) => `[${entry.name}] [${found.field}] ${found.message}`,
                ),
              )
              .join('; ')}`,
          );
        }

        return;
      }

      case 'Doctor': {
        const result = yield* doctor(action.dir ?? cwd, action.check);

        return yield* say(result.message);
      }

      case 'Create': {
        const profile = yield* create(cwd, action.name, action.fields);

        return yield* say(savedText(profile));
      }

      case 'Modify': {
        const profile = yield* modify(cwd, action.name, action.fields);

        return yield* say(savedText(profile));
      }

      case 'Delete': {
        const profile = yield* remove(cwd, action.name);

        return yield* say(`Deleted profile '${profile.name}'.`);
      }
    }
  });
};
