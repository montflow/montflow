import { Console, Effect, Option } from 'effect';
import { Argument, Command, Flag } from 'effect/cli';
// oxlint-disable-next-line montflow/no-node-platform-imports -- the CLI is the update-wizard composition seam; only it touches stdin.
import { createInterface } from 'node:readline';
import type * as ReferencesPkg from '@montflow/references';

const INVOCATION = 'mf references';

const opt = (value: Option.Option<string>): string | undefined => Option.getOrUndefined(value);

const isInteractiveCli = (): boolean => process.stdin.isTTY ?? false;

const optionalString = (name: string, description: string) =>
  Flag.String(name).pipe(Flag.withDescription(description), Flag.optional);

const optionalBoolean = (name: string, description: string) =>
  Flag.Boolean(name).pipe(Flag.withDescription(description), Flag.withDefault(false));

const dirFlag = optionalString('dir', 'Workspace root. Defaults to the working directory.');
const humanFlag = optionalBoolean('human', 'Render readable tables and prose.');
const verboseFlag = optionalBoolean('verbose', 'Add detail to the same lines.');

const renderMode = (config: {
  readonly human: boolean;
  readonly verbose: boolean;
}): ReferencesPkg.Cli.Renderers.RenderOptions => ({
  human: config.human,
  verbose: config.verbose,
});

const exitFailed = Effect.sync(() => {
  process.exitCode = 1;
});

const usage = (message: string): Effect.Effect<void> =>
  Console.log(message).pipe(Effect.andThen(exitFailed));

const refuse = (message: string): Effect.Effect<void> =>
  Console.log(message).pipe(Effect.andThen(exitFailed));

const report = <A, R>(
  self: Effect.Effect<A, string, R>,
  render: (value: A) => string,
): Effect.Effect<void, never, R> =>
  self.pipe(
    Effect.matchEffect({
      onFailure: refuse,
      onSuccess: (value) => Console.log(render(value)),
    }),
  );

const writeRaw = (text: string): Effect.Effect<void> =>
  Effect.sync(() => {
    process.stdout.write(text);
  });

const reportRaw = <R>(self: Effect.Effect<string, string, R>): Effect.Effect<void, never, R> =>
  self.pipe(
    Effect.matchEffect({
      onFailure: refuse,
      onSuccess: writeRaw,
    }),
  );

export const makeCommand = (pkg: typeof ReferencesPkg) => {
  const { Engines, Renderers, UpdateWizard } = pkg.Cli;

  const scope = (dir: Option.Option<string>): ReferencesPkg.Cli.Engines.StoreScope => ({
    cwd: process.cwd(),
    dir: opt(dir),
  });

  const readLineReader: ReferencesPkg.Cli.UpdateWizard.WizardInput['readLine'] = (prompt) =>
    Effect.callback<string, ReferencesPkg.Cli.UpdateWizard.WizardCancel>((resume) => {
      const rl = createInterface({ input: process.stdin, output: process.stdout });
      rl.question(prompt, (line: string) => {
        rl.close();
        resume(Effect.succeed(line));
      });
      rl.on('SIGINT', () => {
        rl.close();
        resume(Effect.fail(new UpdateWizard.WizardCancel('cancel')));
      });
      return Effect.void;
    });

  const doctorCommand = Command.make(
    'doctor',
    {
      check: optionalBoolean('check', 'Report only; write nothing. Non-zero when unhealthy.'),
      human: humanFlag,
      verbose: verboseFlag,
      dir: dirFlag,
    },
    (config) =>
      Effect.gen(function* () {
        const root = yield* Engines.rootOf(scope(config.dir));
        const result = yield* Engines.doctor(root, {
          check: config.check,
          invocation: INVOCATION,
        });
        yield* Console.log(Renderers.doctor(result, renderMode(config)));
        if (!result.healthy) yield* exitFailed;
      }).pipe(Effect.catch(refuse)),
  ).pipe(
    Command.withDescription(
      'Verify the workspace scaffolding, registry, and packaged skills; repair what it can.',
    ),
  );

  const listCommand = Command.make(
    'list',
    {
      status: optionalString('status', 'Only installed or missing clones: installed|missing.'),
      human: humanFlag,
      verbose: verboseFlag,
      dir: dirFlag,
    },
    (config) =>
      report(
        Engines.list(scope(config.dir), { status: opt(config.status), invocation: INVOCATION }),
        (rows) => Renderers.list(rows, renderMode(config)),
      ),
  ).pipe(Command.withDescription('List every reference with its clone presence and purpose.'));

  const showCommand = Command.make(
    'show',
    {
      name: Argument.String('name').pipe(
        Argument.withDescription('Reference slug (the entry directory name).'),
      ),
      dir: dirFlag,
    },
    (config) => reportRaw(Engines.show(scope(config.dir), config.name, INVOCATION)),
  ).pipe(Command.withDescription('Print one entry’s REFERENCE.md bytes.'));

  const verifyCommand = Command.make(
    'verify',
    {
      name: Argument.String('name').pipe(
        Argument.withDescription('Reference slug. Omit to verify the whole store.'),
        Argument.optional,
      ),
      all: optionalBoolean('all', 'Verify every entry in the store.'),
      clones: optionalBoolean('clones', 'Also check local clones (CI-safe; never the network).'),
      human: humanFlag,
      verbose: verboseFlag,
      dir: dirFlag,
    },
    (config) =>
      Effect.gen(function* () {
        const reportValue = yield* Engines.verify(scope(config.dir), {
          name: opt(config.name),
          all: config.all,
          clones: config.clones,
          invocation: INVOCATION,
        });
        yield* Console.log(Renderers.verify(reportValue, renderMode(config)));
        if (reportValue.issueCount > 0) yield* exitFailed;
      }).pipe(Effect.catch(refuse)),
  ).pipe(
    Command.withDescription(
      'Verify committed store bytes, optionally with local clone state. Non-zero on any issue.',
    ),
  );

  const addCommand = Command.make(
    'add',
    {
      url: Argument.String('url').pipe(Argument.withDescription('https repository URL to clone.')),
      name: optionalString('name', 'Slug to register as. Defaults to the URL’s final segment.'),
      ref: optionalString('ref', 'Branch, tag, or commit pin.'),
      purpose: optionalString('purpose', 'One sentence explaining why the reference exists.'),
      human: humanFlag,
      verbose: verboseFlag,
      dir: dirFlag,
    },
    (config) =>
      Effect.gen(function* () {
        const result = yield* Engines.add(scope(config.dir), config.url, {
          name: opt(config.name),
          ref: opt(config.ref),
          purpose: opt(config.purpose),
          invocation: INVOCATION,
        });
        yield* Console.log(Renderers.added(result, renderMode(config)));
        if (result.kind === 'refused' || result.kind === 'failed') yield* exitFailed;
        if (result.kind === 'routed' && Renderers.updateFailed(result.update)) yield* exitFailed;
      }).pipe(Effect.catch(refuse)),
  ).pipe(
    Command.withDescription('Register and clone one https URL. A registered URL routes to update.'),
  );

  const updateCommand = Command.make(
    'update',
    {
      target: Argument.String('target').pipe(
        Argument.withDescription('Reference slug or https URL. Omit when using --all.'),
        Argument.optional,
      ),
      all: optionalBoolean('all', 'Update every entry, sequentially in slug order.'),
      force: optionalBoolean('force', 'Discard local changes in a proven clone.'),
      ref: optionalString('ref', 'Pin <commit|tag|branch>, write it, then refresh.'),
      latest: optionalBoolean('latest', 'Remove the ref pin and follow the tracked branch.'),
      wizard: optionalBoolean('wizard', 'Prompt interactively for the update target.'),
      human: humanFlag,
      verbose: verboseFlag,
      dir: dirFlag,
    },
    (config) =>
      Effect.gen(function* () {
        const target = opt(config.target);
        if (config.all && target !== undefined) {
          return yield* usage('usage: pass either <name|url> or --all, not both');
        }
        if (!config.all && target === undefined) {
          return yield* usage(
            `usage: ${INVOCATION} update <name|url> (or ${INVOCATION} update --all)`,
          );
        }
        const targetFlags = [config.ref, config.latest, config.wizard].filter(Boolean).length;
        if (targetFlags > 1) {
          return yield* usage(
            'usage: --ref, --latest, and --wizard are mutually exclusive; pass one target',
          );
        }
        if (config.wizard && config.all) {
          return yield* usage('usage: --wizard prompts for one entry; pass <name>, not --all');
        }
        if (config.all) {
          const reportValue = yield* Engines.updateAll(scope(config.dir), {
            force: config.force,
            ref: opt(config.ref),
            latest: config.latest,
            invocation: INVOCATION,
          });
          yield* Console.log(Renderers.updatedAll(reportValue, renderMode(config)));
          if (reportValue.failed) yield* exitFailed;
          return;
        }
        if (target === undefined) return;
        const result =
          config.wizard || (opt(config.ref) === undefined && !config.latest && isInteractiveCli())
            ? yield* Engines.updateWizard(scope(config.dir), target, {
                force: config.force,
                invocation: INVOCATION,
                readLine: readLineReader,
              })
            : yield* Engines.update(scope(config.dir), target, {
                force: config.force,
                ref: opt(config.ref),
                latest: config.latest,
                invocation: INVOCATION,
              });
        yield* Console.log(Renderers.updated(result, renderMode(config)));
        if (Renderers.updateFailed(result)) yield* exitFailed;
      }).pipe(Effect.catch(refuse)),
  ).pipe(
    Command.withDescription(
      'Refresh one entry, or --all, by name or URL; pin a ref with --ref, follow latest with --latest, or prompt with --wizard.',
    ),
  );

  const syncCommand = Command.make(
    'sync',
    {
      name: Argument.String('name').pipe(
        Argument.withDescription('Reference slug. Omit when using --all.'),
        Argument.optional,
      ),
      all: optionalBoolean('all', 'Materialize or repair every entry.'),
      human: humanFlag,
      verbose: verboseFlag,
      dir: dirFlag,
    },
    (config) =>
      Effect.gen(function* () {
        const result = yield* Engines.sync(scope(config.dir), {
          name: opt(config.name),
          all: config.all,
          invocation: INVOCATION,
        });
        if ('kind' in result) {
          return yield* refuse(result.message);
        }
        yield* Console.log(Renderers.synced(result, renderMode(config)));
        if (result.failed) yield* exitFailed;
      }).pipe(Effect.catch(refuse)),
  ).pipe(
    Command.withDescription(
      'Materialize missing clones or repair local checkouts. Never writes the store.',
    ),
  );

  const statusCommand = Command.make(
    'status',
    {
      name: Argument.String('name').pipe(
        Argument.withDescription('Reference slug. Omit to report every entry.'),
        Argument.optional,
      ),
      fetch: optionalBoolean('fetch', 'Fetch origin first to report behind/ahead and moved tags.'),
      human: humanFlag,
      verbose: verboseFlag,
      dir: dirFlag,
    },
    (config) =>
      Effect.gen(function* () {
        const result = yield* Engines.status(scope(config.dir), {
          name: opt(config.name),
          fetch: config.fetch,
          invocation: INVOCATION,
        });
        if ('kind' in result) {
          return yield* refuse(result.message);
        }
        yield* Console.log(Renderers.status(result, renderMode(config)));
        if (result.refused) yield* exitFailed;
      }).pipe(Effect.catch(refuse)),
  ).pipe(
    Command.withDescription(
      'Report local clone state for one entry or every entry. Reports never gate.',
    ),
  );

  const removeCommand = Command.make(
    'remove',
    {
      name: Argument.String('name').pipe(Argument.withDescription('Reference slug to unregister.')),
      'keep-clone': optionalBoolean(
        'keep-clone',
        'Unregister the entry but keep its clone directory.',
      ),
      human: humanFlag,
      verbose: verboseFlag,
      dir: dirFlag,
    },
    (config) =>
      report(
        Engines.remove(scope(config.dir), config.name, {
          keepClone: config['keep-clone'],
          invocation: INVOCATION,
        }),
        (result) => Renderers.removed(result, renderMode(config)),
      ),
  ).pipe(
    Command.withDescription('Unregister one entry and, unless --keep-clone, its clean clone.'),
  );

  return Command.make('references').pipe(
    Command.withDescription(
      'Register, materialize, and verify third-party reference clones stored in .agents/@montflow/references.',
    ),
    Command.withSubcommands([
      doctorCommand,
      listCommand,
      showCommand,
      verifyCommand,
      addCommand,
      updateCommand,
      syncCommand,
      statusCommand,
      removeCommand,
    ]),
    Command.provide(Engines.Live),
  );
};
