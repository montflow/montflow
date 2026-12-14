import { Effect, Option, Record } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';
import {
  PAYLOAD_DOCTOR_OUTPUT,
  checkFailed,
  defineCommand,
  defineOutput,
  payloadDoctorRows,
  resolveOutputFields,
  respond,
  usage,
} from '@montflow/cli';
import { optionalBoolean, optionalString } from '@montflow/version/cli';
import { createTrait, listTraits, modifyTrait, showTrait, verifyTraits } from '../store.js';
import { type Trait, TraitError } from '../trait.js';
import { doctor } from './doctor/doctor.js';

const dir = optionalString('dir', 'Workspace root. Defaults to the working directory.').pipe(
  Flag.map(Option.getOrElse(() => process.cwd())),
);

const name = Argument.String('name');

const fields = defineOutput({
  name: { type: 'string', description: 'Trait name.' },
  subject: { type: 'string', description: 'What to assess.' },
  requirement: { type: 'string', description: 'One standalone criterion.' },
  purpose: { type: 'string', description: 'Why the criterion matters.' },
  applicability: { type: 'string', description: 'Scope and exceptions.' },
  body: { type: 'string', description: 'Supporting Markdown.' },
  author: { type: 'string', description: 'Person or team credited for the trait.' },
  source: { type: 'string', description: 'Reference documenting the trait’s origin.' },
});

const findings = defineOutput({
  path: { type: 'string', description: 'Trait file.' },
  message: { type: 'string', description: 'Validation error.' },
});

const row = (trait: Trait) => ({
  ...trait,
  applicability: trait.applicability ?? '',
  author: trait.author ?? '',
  source: trait.source ?? '',
});

const failed = (error: Error) =>
  checkFailed(
    error instanceof TraitError ? `${error.path}: ${error.message}` : error.message,
    'mf traits verify',
  );

const optional = {
  applicability: optionalString('applicability', fields.applicability.description),
  body: optionalString('body', fields.body.description),
  author: optionalString('author', fields.author.description),
  source: optionalString('source', fields.source.description),
};

export const makeCommand = () => {
  const list = defineCommand(
    'list',
    {
      description: 'List repository traits in name order.',
      output: fields,
      config: { dir },
    },
    (input) =>
      Effect.gen(function* () {
        const traits = yield* listTraits(input.dir).pipe(Effect.mapError(failed));
        yield* respond(fields, traits.map(row), input.output);
      }),
  );

  const show = defineCommand(
    'show',
    {
      description: 'Read one trait or comma-separated trait names.',
      output: fields,
      config: { dir, names: Argument.String('names') },
    },
    (input) =>
      Effect.gen(function* () {
        const traits = yield* Effect.forEach(input.names.split(','), (key) =>
          showTrait(input.dir, key.trim()),
        ).pipe(Effect.mapError(failed));

        yield* respond(fields, traits.map(row), input.output);
      }),
  );

  const verify = defineCommand(
    'verify',
    {
      description: 'Report errors in one trait or every trait.',
      output: findings,
      config: { dir, name: name.pipe(Argument.optional) },
    },
    (input) =>
      Effect.gen(function* () {
        const { errors } = yield* verifyTraits(input.dir, Option.getOrUndefined(input.name)).pipe(
          Effect.mapError(failed),
        );

        yield* respond(
          findings,
          errors.map(({ path, message }) => ({ path, message })),
          input.output,
        );

        if (errors.length)
          return yield* checkFailed(
            `${errors.length} trait ${errors.length === 1 ? 'error' : 'errors'}`,
            'mf traits verify',
          );
      }),
  );

  const create = defineCommand(
    'create',
    {
      description: 'Create a trait without overwriting an existing file.',
      output: fields,
      config: {
        dir,
        name,
        subject: Flag.String('subject').pipe(Flag.withDescription(fields.subject.description)),
        requirement: Flag.String('requirement').pipe(
          Flag.withDescription(fields.requirement.description),
        ),
        purpose: Flag.String('purpose').pipe(Flag.withDescription(fields.purpose.description)),
        ...optional,
      },
    },
    (input) =>
      Effect.gen(function* () {
        yield* resolveOutputFields(fields, input.output);

        const trait = yield* createTrait(input.dir, {
          name: input.name,
          subject: input.subject,
          requirement: input.requirement,
          purpose: input.purpose,
          ...Record.getSomes({
            applicability: input.applicability,
            body: input.body,
            author: input.author,
            source: input.source,
          }),
        }).pipe(Effect.mapError(failed));

        yield* respond(fields, [row(trait)], input.output);
      }),
  );

  const modify = defineCommand(
    'modify',
    {
      description: 'Replace supplied fields and preserve omitted fields.',
      output: fields,
      config: {
        dir,
        name,
        subject: optionalString('subject', fields.subject.description),
        requirement: optionalString('requirement', fields.requirement.description),
        purpose: optionalString('purpose', fields.purpose.description),
        ...optional,
      },
    },
    (input) =>
      Effect.gen(function* () {
        yield* resolveOutputFields(fields, input.output);

        const patch = Record.getSomes({
          subject: input.subject,
          requirement: input.requirement,
          purpose: input.purpose,
          applicability: input.applicability,
          body: input.body,
          author: input.author,
          source: input.source,
        });

        if (!Object.keys(patch).length)
          return yield* usage('Supply at least one field.', 'mf traits modify --help');

        const trait = yield* modifyTrait(input.dir, input.name, patch).pipe(
          Effect.mapError(failed),
        );

        yield* respond(fields, [row(trait)], input.output);
      }),
  );

  const install = defineCommand(
    'doctor',
    {
      description: 'Install or check trait packs and packaged trait skills.',
      output: PAYLOAD_DOCTOR_OUTPUT,
      config: { dir, check: optionalBoolean('check', 'Report drift without writing.') },
    },
    (input) =>
      Effect.gen(function* () {
        yield* resolveOutputFields(PAYLOAD_DOCTOR_OUTPUT, input.output);
        const result = yield* doctor(input.dir, input.check);
        yield* respond(PAYLOAD_DOCTOR_OUTPUT, payloadDoctorRows(result), input.output);

        if (!result.healthy) return yield* checkFailed(result.message, 'mf traits doctor');
      }),
  );

  return defineCommand(
    'traits',
    {
      description: 'Author and verify repository traits and trait packs.',
      output: defineOutput({}),
      config: {},
    },
    () => Effect.fail(usage('Choose a traits command.', 'mf traits --help')),
  ).pipe(Command.withSubcommands([list, show, verify, create, modify, install]));
};
