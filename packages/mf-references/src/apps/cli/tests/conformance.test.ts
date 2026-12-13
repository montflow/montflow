import { NodeServices } from '@effect/platform-node';
import { conform } from '@montflow/cli/testing';
import { Effect, Path } from 'effect';
import * as Vitest from '@effect/vitest';
import { Reference } from '../../../index.js';
import { makeCommand } from '../command.apps.module.js';
import * as Engines from '../engines.apps.module.js';
import { mkdirp, realLive, removeTree, seedEntry, seedStoreRoot } from './fixtures.js';

/**
 * Fixture roots live at a fixed path relative to the package, not in a random
 * temp directory: the snapshot stores each run's arguments, `--dir` included,
 * so the root must be the same on every run and every machine.
 */
const BASE = 'node_modules/.cache/mf-references-conformance';

const rootOf = (name: string): string => `${BASE}/${name}`;

const snapshot = (name: string): string =>
  decodeURIComponent(new URL(`./__snapshots__/${name}.json`, import.meta.url).pathname);

const nodeLive = NodeServices.layer;

/** Reset one fixture root and seed it. Returns the absolute root. */
const prepare = <E>(
  name: string,
  seed: (root: string) => Effect.Effect<unknown, E, Engines.EngineDeps>,
): Promise<string> =>
  Effect.gen(function* () {
    const paths = yield* Path.Path;
    const root = paths.resolve(process.cwd(), rootOf(name));
    yield* removeTree(root);
    yield* mkdirp(root);
    yield* seed(root);

    return root;
  }).pipe(Effect.provide(realLive), Effect.provide(nodeLive), Effect.runPromise);

/** Two entries: `alpha` with no clone and `beta` with one. */
const seedPair = (root: string) =>
  Effect.gen(function* () {
    yield* seedStoreRoot(root);
    yield* seedEntry(root, { name: 'alpha' });
    yield* seedEntry(root, { name: 'beta', ref: 'v1' });
    yield* mkdirp(Reference.clonePath(root, 'beta'));
  });

const command = makeCommand();

const run = (name: string, args: ReadonlyArray<string>) =>
  conform({
    command,
    args: [...args, '--dir', rootOf(name)],
    snapshot: snapshot(name),
    program: 'mf references',
  });

Vitest.afterAll(() =>
  Effect.gen(function* () {
    const paths = yield* Path.Path;
    yield* removeTree(paths.resolve(process.cwd(), BASE));
  }).pipe(Effect.provide(nodeLive), Effect.runPromise),
);

Vitest.describe('mf references output contract', () => {
  Vitest.it('doctor --check conforms on a repaired workspace', async () => {
    await prepare('doctor', (root) => Engines.doctor(root, { invocation: 'mf references' }));
    // `target` and `source` are absolute: doctor resolves `--dir` against the working directory.
    await run('doctor', ['doctor', '--check', '--fields', 'check,status,detail,kind,name,state']);
  });

  Vitest.it('list conforms', async () => {
    await prepare('list', (root) =>
      Effect.gen(function* () {
        yield* seedStoreRoot(root);
        yield* seedEntry(root, { name: 'alpha' });
        yield* seedEntry(root, { name: 'beta', ref: 'v1' });
        yield* mkdirp(Reference.clonePath(root, 'beta'));
      }),
    );
    await run('list', ['list']);
  });

  Vitest.it('list --name keeps matching slugs and counts after the filter', async () => {
    await prepare('list-name', seedPair);
    await run('list-name', ['list', '--name', 'b*']);
  });

  Vitest.it('list --name matches nothing and counts zero', async () => {
    await prepare('list-name-none', seedPair);
    await run('list-name-none', ['list', '--name', 'z?']);
  });

  Vitest.it('list --names-only prints only slugs', async () => {
    await prepare('list-names-only', seedPair);
    await run('list-names-only', ['list', '--names-only', '--name', '*a*']);
  });

  Vitest.it('list --names-only with --fields is a usage error', async () => {
    await prepare('list-names-only-fields', seedPair);
    await run('list-names-only-fields', ['list', '--names-only', '--fields', 'slug']);
  });

  Vitest.it('status --name keeps matching entries', async () => {
    await prepare('status-name', seedPair);
    await run('status-name', ['status', '--name', 'a*']);
  });

  Vitest.it('status --names-only prints only slugs', async () => {
    await prepare('status-names-only', seedPair);
    await run('status-names-only', ['status', '--names-only']);
  });

  Vitest.it('status with both <name> and --name is a usage error', async () => {
    await prepare('status-name-both', seedPair);
    await run('status-name-both', ['status', 'alpha', '--name', 'a*']);
  });

  Vitest.it('show --section fails on a missing heading', async () => {
    await prepare('show-section-missing', seedPair);
    await run('show-section-missing', ['show', 'alpha', '--section', 'Absent']);
  });

  Vitest.it('verify conforms', async () => {
    await prepare('verify', (root) =>
      Effect.gen(function* () {
        yield* seedStoreRoot(root);
        yield* seedEntry(root, { name: 'alpha' });
      }),
    );
    await run('verify', ['verify']);
  });

  Vitest.it('add conforms on a refused URL', async () => {
    await prepare('add', seedStoreRoot);
    await run('add', ['add', 'ssh://git@example.test/owner/alpha.git', '--purpose', 'Fixture.']);
  });

  Vitest.it('update --all conforms on an empty store', async () => {
    await prepare('update', seedStoreRoot);
    await run('update', ['update', '--all']);
  });

  Vitest.it('sync --all conforms on an empty store', async () => {
    await prepare('sync', seedStoreRoot);
    await run('sync', ['sync', '--all']);
  });

  Vitest.it('status conforms', async () => {
    await prepare('status', (root) =>
      Effect.gen(function* () {
        yield* seedStoreRoot(root);
        yield* seedEntry(root, { name: 'alpha' });
      }),
    );
    await run('status', ['status']);
  });

  Vitest.it('remove conforms on an unknown entry', async () => {
    await prepare('remove', seedStoreRoot);
    await run('remove', ['remove', 'absent']);
  });
});
