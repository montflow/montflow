import { Effect, Option } from 'effect';
import { Command, Flag } from 'effect/cli';
import {
  checkFailed,
  defineCommand,
  defineOutput,
  respond,
  unhealthyStatus,
  type CommandFailure,
  type Row,
} from '@montflow/cli';
import { optionalBoolean, optionalString } from '@montflow/version/cli';
import * as Engines from './engines.apps.module.js';
import * as Query from './query.apps.module.js';
import { FallbackStore, ModelChain } from '../../modules/index.js';

const dirFlag = optionalString('dir', 'Workspace root. Defaults to the working directory.');

const nameFlag = optionalString('name', Query.NAME_HELP);

const namesOnlyFlag = optionalBoolean('names-only', Query.NAMES_ONLY_HELP);

const statusFlag = optionalString(
  'status',
  `Keep rows with this status: ${Query.DOCTOR_STATUS_VALUES.join(', ')}. ok means healthy.`,
);

const serverFlag = optionalString(
  'server',
  'OpenCode server URL. Defaults to the discovered local service.',
);

const SET_FIX = 'mf model-fallback set --chain <provider/model>,...';

/** Entries of the store in force: the store file, chain models, triggers, issues, legacy options. */
const ENTRIES = defineOutput({
  kind: {
    type: 'string',
    description: 'Entry kind: store, model, trigger, issue, or legacy',
  },
  name: {
    type: 'string',
    description: 'Store path, provider/model, trigger, or issue field',
  },
  detail: {
    type: 'string',
    description: 'Source, chain position, or issue message',
  },
  fix: { type: 'string', description: 'Command or step that repairs the entry; empty when none' },
});

const MODELS = defineOutput({
  rank: { type: 'number', description: 'Position in the ranked list, from 1' },
  label: { type: 'string', description: 'provider/model reference' },
  name: { type: 'string', description: 'Model display name' },
  status: { type: 'string', description: 'Catalog status, e.g. active or deprecated' },
  context: { type: 'number', description: 'Context window in tokens' },
  cost: { type: 'number', description: 'USD per million output tokens' },
  favorite: { type: 'boolean', description: 'Listed in the host favorites' },
  recent: { type: 'boolean', description: 'Listed in the host recents' },
  suggested: { type: 'boolean', description: 'In the suggested chain' },
});

const SET = defineOutput({
  path: { type: 'string', description: 'Store file path' },
  changed: { type: 'boolean', description: 'The store file changed' },
  chain: { type: 'string', description: 'Comma-separated provider/model chain' },
  triggers: { type: 'string', description: 'Comma-separated triggers' },
  unknown: { type: 'string', description: 'Comma-separated models the catalog does not list' },
  checked: { type: 'boolean', description: 'The live catalog confirmed the chain' },
  legacy: { type: 'boolean', description: 'Legacy opencode.jsonc options are still present' },
  note: { type: 'string', description: 'Why the catalog could not check; empty when checked' },
});

const MIGRATE = defineOutput({
  path: { type: 'string', description: 'Store file path' },
  changed: { type: 'boolean', description: 'The store file changed' },
  chain: { type: 'string', description: 'Comma-separated provider/model chain' },
  triggers: { type: 'string', description: 'Comma-separated triggers' },
  cleared: { type: 'boolean', description: 'Legacy opencode.jsonc options were cleared' },
});

const VERIFY = defineOutput({
  path: { type: 'string', description: 'Store file path' },
  chain: { type: 'string', description: 'Comma-separated provider/model chain' },
  triggers: { type: 'string', description: 'Comma-separated triggers' },
  models: { type: 'number', description: 'Models in the chain, all resolved' },
  catalog: { type: 'number', description: 'Models available in the live catalog' },
});

const REMOVE = defineOutput({
  path: { type: 'string', description: 'Store file path' },
  changed: { type: 'boolean', description: 'The store file was removed' },
  cleared: { type: 'boolean', description: 'Legacy opencode.jsonc options were cleared' },
  warning: {
    type: 'string',
    description: 'Why legacy options could not be cleared; empty when none',
  },
});

const DOCTOR = defineOutput({
  name: { type: 'string', description: 'Packaged prompt template name' },
  status: { type: 'string', description: 'Install status of the template' },
  detail: { type: 'string', description: 'What the status means for this template' },
});

const labels = (chain: ReadonlyArray<ModelChain.Ref>): string =>
  chain.map((ref) => FallbackStore.plain(ModelChain.label(ref))).join(',');

const scopeOf = (dir: Option.Option<string>, server: Option.Option<string>): Engines.Scope => {
  const cwd = Option.getOrUndefined(dir) ?? process.cwd();
  const url = Option.getOrUndefined(server);

  return url === undefined ? { cwd } : { cwd, server: url };
};

/** Engine failures are check failures: the engine text is the message. */
const failed =
  (fix: string) =>
  <A, R>(self: Effect.Effect<A, string, R>): Effect.Effect<A, CommandFailure, R> =>
    self.pipe(Effect.mapError((message) => checkFailed(message, fix)));

const entryRows = (result: Engines.ShowResult): ReadonlyArray<Row<typeof ENTRIES>> => [
  { kind: 'store', name: result.path, detail: result.source, fix: '' },
  ...result.chain.map((ref, index) => ({
    kind: 'model',
    name: FallbackStore.plain(ModelChain.label(ref)),
    detail: `position ${index + 1}`,
    fix: '',
  })),
  ...result.triggers.map((trigger) => ({
    kind: 'trigger',
    name: trigger,
    detail: '',
    fix: '',
  })),
  ...result.issues.map((issue) => ({
    kind: 'issue',
    name: issue.field,
    detail: issue.message,
    fix: issue.fix ?? '',
  })),
  ...(result.legacy
    ? [
        {
          kind: 'legacy',
          name: 'opencode.jsonc',
          detail: 'legacy options are ignored',
          fix: 'mf model-fallback migrate',
        },
      ]
    : []),
];

const splitList = (text: string): ReadonlyArray<string> =>
  text
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');

export const makeCommand = () => {
  const showCommand = defineCommand(
    'show',
    {
      description: 'Show the fallback configuration in force and where it came from.',
      output: ENTRIES,
      config: { name: nameFlag, namesOnly: namesOnlyFlag, dir: dirFlag },
    },
    (input) =>
      Effect.gen(function* () {
        yield* Query.checkNamesOnly(input.namesOnly, input.output);

        const result = yield* Engines.show(scopeOf(input.dir, Option.none())).pipe(
          failed('mf model-fallback status'),
        );

        yield* respond(
          ENTRIES,
          Query.matching(entryRows(result), input.name),
          Query.namesView(input.namesOnly, input.output),
        );
      }),
  );

  const statusCommand = defineCommand(
    'status',
    {
      description:
        'Validate the store offline. Exits 1 on a bad store, or with --check when no chain is configured.',
      output: ENTRIES,
      config: {
        check: optionalBoolean('check', 'Fail when no chain is configured.'),
        name: nameFlag,
        namesOnly: namesOnlyFlag,
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        yield* Query.checkNamesOnly(input.namesOnly, input.output);

        const result = yield* Engines.status(scopeOf(input.dir, Option.none())).pipe(
          failed('mf model-fallback status'),
        );

        // Filters narrow the printed rows only; the exit code below always reflects the whole store.
        yield* respond(
          ENTRIES,
          Query.matching(entryRows(result), input.name),
          Query.namesView(input.namesOnly, input.output),
        );

        if (!result.ok) {
          return yield* Effect.fail(
            checkFailed(
              `store at ${result.path} has ${result.issues.length} issue(s)`,
              result.issues[0]?.fix ?? SET_FIX,
            ),
          );
        }

        if (input.check && result.chain.length === 0) {
          return yield* Effect.fail(checkFailed('no chain configured', SET_FIX));
        }
      }),
  );

  const modelsCommand = defineCommand(
    'models',
    {
      description: 'List the models the running host can use, ranked, with a suggested chain.',
      output: MODELS,
      config: {
        dir: dirFlag,
        server: serverFlag,
        limit: Flag.Int('limit').pipe(
          Flag.withDescription('Maximum models to list. Defaults to 20.'),
          Flag.withDefault(20),
        ),
        name: nameFlag,
        namesOnly: namesOnlyFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        yield* Query.checkNamesOnly(input.namesOnly, input.output);

        // --name filters before --limit, so the limit caps the matching models.
        const result = yield* Engines.models(
          scopeOf(input.dir, input.server),
          input.limit,
          Engines.defaultDeps,
          Option.getOrUndefined(input.name),
        ).pipe(failed('mf model-fallback models --server <url>'));

        yield* respond(
          MODELS,
          result.available.map((candidate, index) => ({
            rank: index + 1,
            label: candidate.label,
            name: candidate.name,
            status: candidate.status,
            context: candidate.context,
            cost: candidate.outputCost,
            favorite: candidate.favorite,
            recent: candidate.recent,
            suggested: result.suggested.includes(candidate.label),
          })),
          Query.namesView(input.namesOnly, input.output),
        );
      }),
  );

  const setCommand = defineCommand(
    'set',
    {
      description: 'Write the fallback chain to the store, checked against the live catalog.',
      output: SET,
      config: {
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
      },
    },
    (input) =>
      Engines.set(scopeOf(input.dir, input.server), {
        chain: splitList(input.chain),
        triggers: Option.match(input.trigger, {
          onNone: () => undefined,
          onSome: splitList,
        }),
        allowUnknown: input.allowUnknown,
      }).pipe(
        failed(SET_FIX),
        Effect.flatMap((result) =>
          respond(
            SET,
            [
              {
                path: result.path,
                changed: result.changed,
                chain: labels(result.chain),
                triggers: result.triggers.join(','),
                unknown: result.unknown.join(','),
                checked: result.checked,
                legacy: result.legacy,
                note: result.note ?? '',
              },
            ],
            input.output,
          ),
        ),
      ),
  );

  const migrateCommand = defineCommand(
    'migrate',
    {
      description: 'Move legacy opencode.jsonc options into the store and clear them.',
      output: MIGRATE,
      config: { dir: dirFlag },
    },
    (input) =>
      Engines.migrate(scopeOf(input.dir, Option.none())).pipe(
        failed('mf model-fallback status'),
        Effect.flatMap((result) =>
          respond(
            MIGRATE,
            [
              {
                path: result.path,
                changed: result.changed,
                chain: labels(result.chain),
                triggers: result.triggers.join(','),
                cleared: result.cleared,
              },
            ],
            input.output,
          ),
        ),
      ),
  );

  const verifyCommand = defineCommand(
    'verify',
    {
      description: 'Check the configured chain against the live catalog. Needs a running host.',
      output: VERIFY,
      config: { dir: dirFlag, server: serverFlag },
    },
    (input) =>
      Engines.verify(scopeOf(input.dir, input.server)).pipe(
        failed('mf model-fallback models'),
        Effect.flatMap((result) =>
          respond(
            VERIFY,
            [
              {
                path: result.path,
                chain: labels(result.chain),
                triggers: result.triggers.join(','),
                models: result.chain.length,
                catalog: result.catalog,
              },
            ],
            input.output,
          ),
        ),
      ),
  );

  const doctorCommand = defineCommand(
    'doctor',
    {
      description:
        'Install or check the packaged prompt template. Exits 1 when the install is unhealthy.',
      output: DOCTOR,
      config: {
        check: optionalBoolean('check', 'Report only; never write.'),
        status: statusFlag,
        name: nameFlag,
        namesOnly: namesOnlyFlag,
        dir: dirFlag,
      },
    },
    (input) =>
      Effect.gen(function* () {
        yield* Query.checkNamesOnly(input.namesOnly, input.output);
        yield* Query.checkStatus(input.status);

        const result = yield* Engines.doctor(scopeOf(input.dir, Option.none()), input.check).pipe(
          failed('mf model-fallback doctor'),
        );

        // Filters narrow the printed rows only; the exit code below always reflects every template.
        const rows = result.artifacts
          .filter((artifact) => Query.hasStatus(input.status, artifact.status))
          .map((artifact) => ({
            name: artifact.name,
            status: artifact.status,
            detail: artifact.detail ?? '',
          }));

        yield* respond(
          DOCTOR,
          Query.matching(rows, input.name),
          Query.namesView(input.namesOnly, input.output),
        );

        if (!result.healthy) {
          // The engine's message carries glyphs and a repeated list; the rows above already say which.
          const bad = result.artifacts
            .filter((artifact) => unhealthyStatus(artifact.status))
            .map((artifact) => artifact.name);

          const message =
            bad.length === 0
              ? 'prompt templates are not usable'
              : `prompt template(s) not usable: ${bad.join(', ')}`;

          return yield* Effect.fail(checkFailed(message, 'mf model-fallback doctor'));
        }
      }),
  );

  const removeCommand = defineCommand(
    'remove',
    {
      description: 'Remove the store file and clear legacy options, so no chain is in force.',
      output: REMOVE,
      config: { dir: dirFlag },
    },
    (input) =>
      Engines.remove(scopeOf(input.dir, Option.none())).pipe(
        failed('mf model-fallback status'),
        Effect.flatMap((result) =>
          respond(
            REMOVE,
            [
              {
                path: result.path,
                changed: result.changed,
                cleared: result.cleared,
                warning: result.warning ?? '',
              },
            ],
            input.output,
          ),
        ),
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
