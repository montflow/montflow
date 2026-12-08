import { Effect, Option } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';
import {
  checkFailed,
  defineCommand,
  defineOutput,
  matchesGlob,
  respond,
  usage,
  type CommandFailure,
  type OutputFlags,
} from '@montflow/cli';
import { optionalBoolean, optionalString } from '@montflow/version/cli';
import * as Prompts from '../../modules/prompts/index.js';
import { PromptStore } from '../../services/index.js';
import * as Engines from './engines.apps.module.js';

const dirFlag = optionalString('dir', 'Workspace root. Defaults to the working directory.');

const nameFlag = optionalString(
  'name',
  'Keep names matching a glob: * any run of characters, ? one character.',
);

const namesOnlyFlag = optionalBoolean('names-only', 'Print only each name. Same as --fields name.');

/** Drift states `doctor --status` accepts. */
const DOCTOR_STATUSES = ['ok', 'stale', 'missing'] as const;

type DoctorStatus = (typeof DOCTOR_STATUSES)[number];

const isDoctorStatus = (value: string): value is DoctorStatus =>
  DOCTOR_STATUSES.some((status) => status === value);

/**
 * `--names-only` selects the name field alone. It conflicts with `--fields`,
 * so the two cannot both pick the columns.
 */
const namesOnlyOutput = (
  namesOnly: boolean,
  output: OutputFlags,
  field: string,
): Effect.Effect<OutputFlags, CommandFailure> => {
  if (!namesOnly) return Effect.succeed(output);

  if (output.fields !== undefined) {
    return Effect.fail(
      usage('--names-only and --fields cannot be combined', 'drop one of --names-only or --fields'),
    );
  }

  return Effect.succeed({ ...output, fields: [field] });
};

const nameArg = Argument.String('name').pipe(
  Argument.withDescription('Prompt name (the file slug).'),
);

const modelFlag = optionalString(
  'model',
  'Model as provider/model-id. Defaults to the prompt own model.',
);

const variableFlag = optionalString(
  'variable',
  'Variable spec: name, name:o (optional), name:d=<text> (default). Comma-separated.',
);

const editFlags = {
  dir: dirFlag,
  description: optionalString('description', 'One-line summary.'),
  model: optionalString('model', 'Pinned model as provider/model-id.'),
  skills: optionalString('skills', 'Comma-separated skill names the run loads.'),
  variables: variableFlag,
};

const raw = (text: string) =>
  Effect.sync(() => {
    process.stdout.write(`${text}\n`);
  });

const failed = (fix: string) => (message: string) => checkFailed(message, fix);

const DOCTOR_OUTPUT = defineOutput({
  skill: { type: 'string', description: 'Shipped skill name.' },
  status: {
    type: 'string',
    description: 'ok, stale, mismatched, missing, installed, or repaired.',
  },
  detail: { type: 'string', description: 'Why the skill is in that status; empty when none.' },
});

const LIST_OUTPUT = defineOutput({
  name: { type: 'string', description: 'Prompt name (the file slug).' },
  warnings: { type: 'number', description: 'Warning-severity findings for the prompt.' },
  description: { type: 'string', description: 'One-line summary.', verbose: true },
  model: { type: 'string', description: 'Pinned model; empty when none.', verbose: true },
  variables: { type: 'number', description: 'Declared variable count.', verbose: true },
  required: { type: 'number', description: 'Required variable count.', verbose: true },
});

const INSPECT_OUTPUT = defineOutput({
  variable: { type: 'string', description: 'Variable name.' },
  type: { type: 'string', description: 'text, textarea, select, or confirm.' },
  required: { type: 'boolean', description: 'The run cannot dispatch without a value.' },
  default: { type: 'string', description: 'Value used when left blank; empty when none.' },
  value: { type: 'string', description: 'Effective value given the supplied key=value pairs.' },
  missing: { type: 'boolean', description: 'Required, with no value and no default.' },
  prompt: { type: 'string', description: 'Prompt name.', verbose: true },
  description: { type: 'string', description: 'Prompt description.', verbose: true },
  model: { type: 'string', description: 'Pinned model; empty when none.', verbose: true },
  skills: { type: 'string', description: 'Comma-separated skills the run loads.', verbose: true },
});

const VERIFY_OUTPUT = defineOutput({
  prompt: { type: 'string', description: 'Prompt name.' },
  severity: { type: 'string', description: 'error or warning.' },
  field: { type: 'string', description: 'The prompt field the finding is about.' },
  line: { type: 'number', description: 'Template line, or 0 when not about a line.' },
  message: { type: 'string', description: 'What is wrong.' },
  fix: { type: 'string', description: 'How to fix it; empty when none.' },
  expected: {
    type: 'string',
    description: 'The variables JSON the template implies, on the first finding.',
    verbose: true,
  },
});

const SAVE_OUTPUT = defineOutput({
  prompt: { type: 'string', description: 'Prompt name.' },
  action: { type: 'string', description: 'created or saved.' },
  variables: { type: 'number', description: 'Declared variable count.' },
});

const DELETE_OUTPUT = defineOutput({
  prompt: { type: 'string', description: 'Prompt name.' },
  action: { type: 'string', description: 'deleted.' },
});

const RAW_OUTPUT = defineOutput({});

const findings = (name: string, result: Prompts.VerifyResult) =>
  result.issues.map((found, index) => ({
    prompt: name,
    severity: found.severity ?? 'error',
    field: found.field,
    line: found.line ?? 0,
    message: found.message,
    fix: found.fix ?? '',
    expected: index === 0 ? (result.expectedVariables ?? '') : '',
  }));

const BINARY_EXECUTE_INVOCATION = 'mf prompts execute';

const BINARY_DOCTOR_INVOCATION = 'mf prompts doctor';

const scope = (dir: Option.Option<string>): Engines.StoreScope => ({
  cwd: Option.getOrUndefined(dir) ?? process.cwd(),
});

export const makeCommand = () => {
  const valuesArg = Argument.String('values').pipe(
    Argument.variadic,
    Argument.map(Engines.keyValues),
    Argument.withDescription('Variable values, as key=value pairs.'),
  );

  const doctorCommand = defineCommand(
    'doctor',
    {
      description: 'Install or verify the packaged prompt skills.',
      output: DOCTOR_OUTPUT,
      config: {
        check: optionalBoolean(
          'check',
          'Report only; never write. Non-zero when the skills are unusable.',
        ),
        name: nameFlag,
        status: optionalString(
          'status',
          'Keep skills in one drift state: ok, stale, or missing. The exit code still reflects every skill.',
        ),
        namesOnly: namesOnlyFlag,
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        const root = Option.getOrUndefined(input.dir) ?? process.cwd();
        const name = Option.getOrUndefined(input.name);
        const status = Option.getOrUndefined(input.status);
        const output = yield* namesOnlyOutput(input.namesOnly, input.output, 'skill');

        if (status !== undefined && !isDoctorStatus(status)) {
          return yield* usage(
            `unknown status: ${status}`,
            `mf prompts doctor --status ${DOCTOR_STATUSES.join('|')}`,
          );
        }

        const result = yield* Engines.doctor(root, input.check, BINARY_DOCTOR_INVOCATION).pipe(
          Effect.mapError(failed('mf prompts doctor')),
        );

        yield* respond(
          DOCTOR_OUTPUT,
          result.skills
            .filter((skill) => name === undefined || matchesGlob(name, skill.name))
            .filter((skill) => status === undefined || skill.status === status)
            .map((skill) => ({
              skill: skill.name,
              status: skill.status,
              detail: skill.detail ?? '',
            })),
          output,
        );

        if (!result.healthy) {
          return yield* checkFailed(
            `prompts skills are not usable (${result.status})`,
            BINARY_DOCTOR_INVOCATION,
          );
        }
      }),
  );

  const listCommand = defineCommand(
    'list',
    {
      description: 'List stored prompt names.',
      output: LIST_OUTPUT,
      config: {
        dir: dirFlag,
        status: optionalString(
          'status',
          'Keep only prompts whose file verifies (valid) or fails verification (invalid).',
        ),
        name: nameFlag,
        namesOnly: namesOnlyFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        const output = yield* namesOnlyOutput(input.namesOnly, input.output, 'name');

        const status = yield* Engines.resolveListStatus(Option.getOrUndefined(input.status)).pipe(
          Effect.mapError((message) => usage(message, 'mf prompts list --status valid')),
        );

        const name = Option.getOrUndefined(input.name);

        const entries = yield* Engines.list(scope(input.dir), { status }).pipe(
          Effect.mapError(failed('mf prompts list')),
        );

        return yield* respond(
          LIST_OUTPUT,
          entries
            .filter(({ prompt }) => name === undefined || matchesGlob(name, prompt.name))
            .map(({ prompt, warningCount }) => ({
              name: prompt.name,
              warnings: warningCount,
              description: prompt.description,
              model: prompt.model,
              variables: prompt.variables.length,
              required: prompt.variables.filter((variable) => variable.required).length,
            })),
          output,
        );
      }),
  );

  const inspectCommand = defineCommand(
    'inspect',
    {
      description: 'Show a prompt: one record per variable, with its type, default, and value.',
      output: INSPECT_OUTPUT,
      config: { dir: dirFlag, name: nameArg, values: valuesArg },
    },
    (input) =>
      Effect.gen(function* () {
        const { summary } = yield* Engines.inspect(scope(input.dir), input.name, input.values).pipe(
          Effect.mapError(failed('mf prompts list')),
        );

        return yield* respond(
          INSPECT_OUTPUT,
          summary.variables.map((variable) => ({
            variable: variable.name,
            type: variable.type,
            required: variable.required,
            default: variable.default,
            value: variable.value,
            missing: summary.missing.includes(variable.name),
            prompt: summary.name,
            description: summary.description,
            model: summary.model,
            skills: summary.skills.join(','),
          })),
          input.output,
        );
      }),
  );

  const executeCommand = defineCommand(
    'execute',
    {
      description:
        'Validate and render a prompt for execution. Prints the rendered text raw; use /mf-prompts execute or the prompt_execute tool to run it.',
      output: RAW_OUTPUT,
      config: { dir: dirFlag, model: modelFlag, name: nameArg, values: valuesArg },
    },
    (input) =>
      Effect.gen(function* () {
        const fix = `mf prompts inspect ${input.name}`;

        const resolved = yield* Engines.plan(
          {
            ...scope(input.dir),
            model: Option.getOrUndefined(input.model),
            values: input.values,
            invocation: BINARY_EXECUTE_INVOCATION,
            doctorInvocation: BINARY_DOCTOR_INVOCATION,
          },
          input.name,
        ).pipe(Effect.mapError(failed(fix)));

        if (!resolved.ok) return yield* checkFailed(resolved.message, fix);

        return yield* raw(`Rendered for ${resolved.model}:\n\n${resolved.text}`);
      }),
  );

  const showCommand = defineCommand(
    'show',
    {
      description: 'Print a prompt raw template.',
      output: RAW_OUTPUT,
      config: { dir: dirFlag, name: nameArg },
    },
    (input) =>
      Engines.load(scope(input.dir), input.name).pipe(
        Effect.mapError(failed('mf prompts list')),
        Effect.flatMap((prompt) =>
          raw(
            prompt.template === ''
              ? `(prompt '${prompt.name}' has an empty template)`
              : prompt.template,
          ),
        ),
      ),
  );

  const verifyCommand = defineCommand(
    'verify',
    {
      description: 'Mechanically verify one or every prompt file. Non-zero when any fails.',
      output: VERIFY_OUTPUT,
      config: {
        dir: dirFlag,
        name: Argument.String('name').pipe(
          Argument.withDescription('Prompt name. Omit to verify every prompt.'),
          Argument.optional,
        ),
        all: optionalBoolean('all', 'Verify every prompt in the store.'),
        strict: optionalBoolean(
          'strict',
          'Treat unresolved skill references as errors instead of warnings.',
        ),
      },
    },
    (input) =>
      Effect.gen(function* () {
        const name = Option.getOrUndefined(input.name);

        if (input.all || name === undefined) {
          const all = yield* Engines.verifyAll(scope(input.dir), { strict: input.strict }).pipe(
            Effect.mapError(failed('mf prompts list')),
          );

          yield* respond(
            VERIFY_OUTPUT,
            all.entries.flatMap((entry) => findings(entry.name, entry.result)),
            input.output,
          );

          const invalid = all.entries.filter((entry) => !entry.result.valid);

          if (invalid.length > 0) {
            return yield* checkFailed(
              `${invalid.length} of ${all.entries.length} prompts failed verification`,
              `mf prompts verify ${invalid[0]?.name ?? '--all'}`,
            );
          }

          return;
        }

        const result = yield* Engines.verify(scope(input.dir), name, {
          strict: input.strict,
        }).pipe(Effect.mapError(failed('mf prompts list')));

        yield* respond(VERIFY_OUTPUT, findings(name, result), input.output);

        if (!result.valid) {
          return yield* checkFailed(`'${name}' failed verification`, `mf prompts verify ${name}`);
        }
      }),
  );

  const renderCommand = defineCommand(
    'render',
    {
      description: 'Render a prompt to text without running an agent. Prints the text raw.',
      output: RAW_OUTPUT,
      config: { dir: dirFlag, name: nameArg, values: valuesArg },
    },
    (input) =>
      Engines.render(scope(input.dir), input.name, input.values).pipe(
        Effect.mapError(failed(`mf prompts inspect ${input.name}`)),
        Effect.flatMap(raw),
      ),
  );

  const createCommand = defineCommand(
    'create',
    {
      description: 'Create a prompt file.',
      output: SAVE_OUTPUT,
      config: {
        ...editFlags,
        name: nameArg,
        template: Flag.String('template').pipe(Flag.withDescription('Prompt text. Required.')),
      },
    },
    (input) =>
      Engines.create({
        ...scope(input.dir),
        name: input.name,
        template: input.template,
        description: Option.getOrUndefined(input.description),
        model: Option.getOrUndefined(input.model),
        skills: Engines.variableFlag(Option.getOrUndefined(input.skills)),
        variables: Engines.variableFlag(Option.getOrUndefined(input.variables)),
      }).pipe(
        Effect.mapError(failed('mf prompts create --help')),
        Effect.flatMap((prompt) =>
          respond(
            SAVE_OUTPUT,
            [{ prompt: prompt.name, action: 'created', variables: prompt.variables.length }],
            input.output,
          ),
        ),
      ),
  );

  const modifyCommand = defineCommand(
    'modify',
    {
      description: 'Update a prompt file in place.',
      output: SAVE_OUTPUT,
      config: {
        ...editFlags,
        name: nameArg,
        template: optionalString('template', 'Replacement prompt text. Omit to keep it.'),
      },
    },
    (input) =>
      Engines.modify({
        ...scope(input.dir),
        name: input.name,
        template: Option.getOrUndefined(input.template),
        description: Option.getOrUndefined(input.description),
        model: Option.getOrUndefined(input.model),
        skills: Engines.variableFlag(Option.getOrUndefined(input.skills)),
        variables: Engines.variableFlag(Option.getOrUndefined(input.variables)),
      }).pipe(
        Effect.mapError(failed('mf prompts list')),
        Effect.flatMap((prompt) =>
          respond(
            SAVE_OUTPUT,
            [{ prompt: prompt.name, action: 'saved', variables: prompt.variables.length }],
            input.output,
          ),
        ),
      ),
  );

  const deleteCommand = defineCommand(
    'delete',
    {
      description: 'Delete a prompt file.',
      output: DELETE_OUTPUT,
      config: { dir: dirFlag, name: nameArg },
    },
    (input) =>
      Engines.remove(scope(input.dir), input.name).pipe(
        Effect.mapError(failed('mf prompts list')),
        Effect.flatMap(() =>
          respond(DELETE_OUTPUT, [{ prompt: input.name, action: 'deleted' }], input.output),
        ),
      ),
  );

  return Command.make('prompts').pipe(
    Command.withDescription(
      'Inspect, verify, and execute reusable prompt templates stored in .agents/@montflow/prompts.',
    ),
    Command.withSubcommands([
      doctorCommand,
      listCommand,
      inspectCommand,
      executeCommand,
      showCommand,
      verifyCommand,
      renderCommand,
      createCommand,
      modifyCommand,
      deleteCommand,
    ]),
    Command.provide(PromptStore.Default),
  );
};
