import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import { conform, MODES } from '@montflow/cli/testing';
import { FallbackStore } from '../../../modules/index.js';
import * as Doctor from '../../doctor/index.js';
import { makeCommand } from '../index.js';

/**
 * A fixed relative workspace, so the `--dir` argument recorded in the snapshot
 * is the same on every machine and every run. Removed before and after the case.
 */
const WORKSPACE = 'node_modules/.tmp/mf-model-fallback-conformance';

const withWorkspace = <A, E, R>(use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.remove(WORKSPACE, { recursive: true, force: true });

    return yield* use(WORKSPACE).pipe(
      Effect.ensuring(
        fs
          .remove(WORKSPACE, { recursive: true, force: true })
          .pipe(Effect.ignore({ log: 'Warn', message: 'conformance workspace cleanup failed' })),
      ),
    );
  });

const seedStore = (root: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const target = yield* FallbackStore.file(root);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.writeFileString(target, text);
  });

const STORE = '{"version":1,"chain":["a/one","b/two"],"triggers":["auth"]}\n';

const subcommand = (name: string) =>
  makeCommand()
    .subcommands.flatMap((group) => group.commands)
    .find((command) => command.name === name);

/** Runs one subcommand in every mode (or the given ones) against a committed snapshot file. */
const conformSub = (
  name: string,
  args: ReadonlyArray<string>,
  snapshot: string,
  modes: ReadonlyArray<(typeof MODES)[number]> = MODES,
) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const command = subcommand(name);

    if (command === undefined) return yield* Effect.die(`${name} subcommand is missing`);

    yield* Effect.promise(() =>
      conform({
        command,
        args,
        snapshot: path.join(import.meta.dirname, 'snapshots', snapshot),
        modes,
        program: 'mf model-fallback',
      }),
    );
  });

Vitest.layer(NodeServices.layer)('mf model-fallback status conformance', (it) => {
  it.effect('conforms in every output mode', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;

        yield* seedStore(root, '{"version":1,"chain":["a/one","b/two"],"triggers":["auth"]}\n');

        const status = makeCommand()
          .subcommands.flatMap((group) => group.commands)
          .find((command) => command.name === 'status');

        if (status === undefined) return yield* Effect.die('status subcommand is missing');

        yield* Effect.promise(() =>
          conform({
            command: status,
            args: ['--dir', root],
            snapshot: path.join(import.meta.dirname, 'snapshots', 'status.conformance.json'),
            program: 'mf model-fallback',
          }),
        );
      }),
    ),
  );
});

Vitest.layer(NodeServices.layer)('mf model-fallback query flag conformance', (it) => {
  it.effect('show --name keeps only matching rows, and --count counts them', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        yield* seedStore(root, STORE);
        yield* conformSub('show', ['--dir', root, '--name', 'a/*'], 'show.name.conformance.json');
      }),
    ),
  );

  it.effect('show --names-only prints only the name field', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        yield* seedStore(root, STORE);
        yield* conformSub(
          'show',
          ['--dir', root, '--names-only'],
          'show.names-only.conformance.json',
        );
      }),
    ),
  );

  it.effect('show --names-only --fields is a usage error', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        yield* seedStore(root, STORE);
        yield* conformSub(
          'show',
          ['--dir', root, '--names-only', '--fields', 'kind'],
          'show.names-only-fields.conformance.json',
          ['agent', 'json'],
        );
      }),
    ),
  );

  it.effect('status --name keeps only matching rows, and the exit code stays whole-store', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        yield* seedStore(root, STORE);
        yield* conformSub(
          'status',
          ['--dir', root, '--name', 'b/*'],
          'status.name.conformance.json',
        );
      }),
    ),
  );

  it.effect('status --names-only prints only the name field', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        yield* seedStore(root, STORE);
        yield* conformSub(
          'status',
          ['--dir', root, '--names-only'],
          'status.names-only.conformance.json',
        );
      }),
    ),
  );

  it.effect('models --names-only --fields is a usage error before any host is read', () =>
    withWorkspace((root) =>
      conformSub(
        'models',
        ['--dir', root, '--names-only', '--fields', 'label'],
        'models.names-only-fields.conformance.json',
        ['agent', 'json'],
      ),
    ),
  );

  it.effect('doctor --status missing keeps the drifted template and exits 1', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* fs.makeDirectory(root, { recursive: true });
        yield* conformSub(
          'doctor',
          ['--dir', root, '--check', '--status', 'missing'],
          'doctor.status-missing.conformance.json',
        );
      }),
    ),
  );

  it.effect('doctor --status ok keeps the healthy template and exits 0', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* fs.makeDirectory(root, { recursive: true });
        yield* Doctor.run(root, { check: false });
        yield* conformSub(
          'doctor',
          ['--dir', root, '--check', '--status', 'ok'],
          'doctor.status-ok.conformance.json',
        );
      }),
    ),
  );

  it.effect('doctor --status stale keeps the edited template and exits 1', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* fs.makeDirectory(root, { recursive: true });
        yield* Doctor.run(root, { check: false });
        yield* fs.writeFileString(
          yield* Doctor.installedPrompt(root, 'mf-model-fallback-setup'),
          '{"name":"edited"}\n',
        );
        yield* conformSub(
          'doctor',
          ['--dir', root, '--check', '--status', 'stale'],
          'doctor.status-stale.conformance.json',
        );
      }),
    ),
  );

  it.effect('doctor --name with no match prints no rows and keeps the exit code', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* fs.makeDirectory(root, { recursive: true });
        yield* Doctor.run(root, { check: false });
        yield* conformSub(
          'doctor',
          ['--dir', root, '--check', '--name', 'nothing-matches*'],
          'doctor.name-empty.conformance.json',
        );
      }),
    ),
  );

  it.effect('doctor --status with an unknown value is a usage error', () =>
    withWorkspace((root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* fs.makeDirectory(root, { recursive: true });
        yield* conformSub(
          'doctor',
          ['--dir', root, '--check', '--status', 'bogus'],
          'doctor.status-unknown.conformance.json',
          ['agent', 'json'],
        );
      }),
    ),
  );
});
