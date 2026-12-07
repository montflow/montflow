import { Console, Effect, Option, Schema } from 'effect';
import { Command, Flag } from 'effect/cli';
import {
  exitFailed,
  optionalBoolean,
  optionalString,
  reportCommandResult,
} from '@montflow/version/cli';
import * as Engines from './engines.apps.module.js';
import { ModelChain } from '../../modules/index.js';
import * as Renderers from './renderers.apps.module.js';

/** Pretty-printed JSON for CLI output; the value shape is the caller's, so it is typed unknown. */
const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown, { space: 2 }));

const dirFlag = optionalString('dir', 'Workspace root. Defaults to the working directory.');

const serverFlag = optionalString(
  'server',
  'OpenCode server URL. Defaults to the discovered local service.',
);

const jsonFlag = optionalBoolean('json', 'Print the result as JSON.');

const reportModelResult = <A, R>(
  self: Effect.Effect<A, string, R>,
  render: (value: A) => string,
  json: boolean,
  serialize: (value: A) => string = (value) => toJson(value),
) => reportCommandResult(self, json ? serialize : render);

const scopeOf = (dir: Option.Option<string>, server: Option.Option<string>): Engines.Scope => {
  const cwd = Option.getOrUndefined(dir) ?? process.cwd();
  const url = Option.getOrUndefined(server);

  return url === undefined ? { cwd } : { cwd, server: url };
};

const withLabels = <A extends { readonly chain: ReadonlyArray<ModelChain.Ref> }>(value: A) => ({
  ...value,
  chain: value.chain.map(ModelChain.label),
});

export const makeCommand = () => {
  const showCommand = Command.make('show', { dir: dirFlag, json: jsonFlag }, (config) =>
    reportModelResult(
      Engines.show(scopeOf(config.dir, Option.none())),
      Renderers.show,
      config.json,
      (value) => toJson(withLabels(value)),
    ),
  );

  const statusCommand = Command.make(
    'status',
    {
      check: optionalBoolean('check', 'Fail when no chain is configured.'),
      dir: dirFlag,
      json: jsonFlag,
    },
    (config) =>
      Effect.gen(function* () {
        const result = yield* Engines.status(scopeOf(config.dir, Option.none()));
        yield* Console.log(config.json ? toJson(withLabels(result)) : Renderers.status(result));

        if (!result.ok || (config.check && result.chain.length === 0)) {
          if (config.check && result.chain.length === 0 && !config.json) {
            yield* Console.log('No chain configured. Run `mf model-fallback set --chain ...`.');
          }

          yield* exitFailed;
        }
      }).pipe(
        Effect.catch((message) =>
          Console.log(message).pipe(Effect.andThen(exitFailed), Effect.asVoid),
        ),
      ),
  );

  const modelsCommand = Command.make(
    'models',
    {
      dir: dirFlag,
      server: serverFlag,
      json: jsonFlag,
      limit: Flag.Int('limit').pipe(
        Flag.withDescription('Maximum models to list. Defaults to 20.'),
        Flag.withDefault(20),
      ),
    },
    (config) =>
      reportModelResult(
        Engines.models(scopeOf(config.dir, config.server), config.limit),
        Renderers.models,
        config.json,
      ),
  );

  const setCommand = Command.make(
    'set',
    {
      chain: Flag.String('chain').pipe(
        Flag.withDescription('Comma-separated chain: <provider/model>[,<provider/model>...].'),
      ),
      trigger: optionalString(
        'trigger',
        'Comma-separated triggers. Defaults to quota,rate-limit,auth.',
      ),
      allowUnknown: optionalBoolean(
        'allow-unknown',
        'Write models the live catalog does not list.',
      ),
      dir: dirFlag,
      server: serverFlag,
      json: jsonFlag,
    },
    (config) =>
      reportModelResult(
        Engines.set(scopeOf(config.dir, config.server), {
          chain: config.chain
            .split(',')
            .map((entry) => entry.trim())
            .filter((entry) => entry !== ''),
          triggers:
            Option.getOrUndefined(config.trigger) === undefined
              ? undefined
              : (Option.getOrUndefined(config.trigger) ?? '')
                  .split(',')
                  .map((entry) => entry.trim())
                  .filter((entry) => entry !== ''),
          allowUnknown: config.allowUnknown,
        }),
        Renderers.set,
        config.json,
        (value) => toJson(withLabels(value)),
      ),
  );

  const migrateCommand = Command.make('migrate', { dir: dirFlag, json: jsonFlag }, (config) =>
    reportModelResult(
      Engines.migrate(scopeOf(config.dir, Option.none())),
      Renderers.migrate,
      config.json,
      (value) => toJson(withLabels(value)),
    ),
  );

  const verifyCommand = Command.make(
    'verify',
    { dir: dirFlag, server: serverFlag, json: jsonFlag },
    (config) =>
      reportModelResult(
        Engines.verify(scopeOf(config.dir, config.server)),
        Renderers.verify,
        config.json,
        (value) => toJson(withLabels(value)),
      ),
  );

  const doctorCommand = Command.make(
    'doctor',
    { check: optionalBoolean('check', 'Report only; never write.'), dir: dirFlag, json: jsonFlag },
    (config) =>
      Effect.gen(function* () {
        const result = yield* Engines.doctor(scopeOf(config.dir, Option.none()), config.check);
        yield* Console.log(config.json ? toJson(result) : Renderers.doctor(result));

        if (!result.healthy) yield* exitFailed;
      }).pipe(
        Effect.catch((message) =>
          Console.log(message).pipe(Effect.andThen(exitFailed), Effect.asVoid),
        ),
      ),
  );

  const removeCommand = Command.make('remove', { dir: dirFlag, json: jsonFlag }, (config) =>
    reportModelResult(
      Engines.remove(scopeOf(config.dir, Option.none())),
      Renderers.remove,
      config.json,
    ),
  );

  return Command.make('model-fallback').pipe(
    Command.withDescription(
      'Show, set, and verify model fallback chains for this workspace, and install the packaged prompt.',
    ),
    Command.withSubcommands([
      statusCommand,
      showCommand,
      modelsCommand,
      setCommand,
      migrateCommand,
      verifyCommand,
      doctorCommand,
      removeCommand,
    ]),
  );
};
