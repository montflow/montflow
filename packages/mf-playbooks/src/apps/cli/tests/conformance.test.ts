import { NodeServices } from '@effect/platform-node';
import { conform } from '@montflow/cli/testing';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import { makeCommand } from '../index.js';

const put = (root: string, parts: ReadonlyArray<string>, file: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = path.join(root, ...parts);
    yield* fs.makeDirectory(dir, { recursive: true });
    yield* fs.writeFileString(path.join(dir, file), text);
  });

const STORE = ['.agents', '@montflow', 'playbooks'];

/** A temp root with two shipped playbooks, one extension, and one verify warning. */
const withRoot = <A, E, R>(name: string, use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    // Fixed path: the snapshot records the `--dir` argument, so it cannot be random.
    const root = `node_modules/.tmp/mf-playbooks-conformance-${name}`;
    yield* fs.remove(root, { recursive: true, force: true });
    yield* Effect.addFinalizer(() =>
      fs.remove(root, { recursive: true, force: true }).pipe(Effect.orDie),
    );
    yield* put(
      root,
      [...STORE, 'alpha'],
      'PLAYBOOK.md',
      '---\nname: alpha\ndescription: First playbook.\nkind: entry\nprinciples:\n  - p1\n---\n\n# Alpha\n\n1. Do alpha.\n',
    );
    yield* put(
      root,
      [...STORE, 'beta'],
      'PLAYBOOK.md',
      '---\nname: beta\ndescription: Second playbook.\nkind: primitive\n---\n\n# Beta\n\n1. Do beta.\n',
    );
    yield* put(
      root,
      [...STORE, 'extensions', 'beta'],
      'PLAYBOOK.md',
      '---\nname: beta\nextends: beta\n---\n\n- Local beta rule.\n',
    );

    return yield* use(root);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

/** A temp root with one playbook whose body has headed sections, for `show --section`. */
const withGuideRoot = <A, E, R>(use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    // Fixed path: the snapshot records the `--dir` argument, so it cannot be random.
    const root = 'node_modules/.tmp/mf-playbooks-conformance-section';
    yield* fs.remove(root, { recursive: true, force: true });
    yield* Effect.addFinalizer(() =>
      fs.remove(root, { recursive: true, force: true }).pipe(Effect.orDie),
    );
    yield* put(
      root,
      [...STORE, 'guide'],
      'PLAYBOOK.md',
      '---\nname: guide\ndescription: Guide.\n---\n\n# Guide\n\nIntro.\n\n## Rules\n\n1. Do the rule.\n\n## Reply\n\nSay done.\n',
    );

    return yield* use(root);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const snapshot = (name: string): string =>
  new URL(`./snapshots/${name}.json`, import.meta.url).pathname;

Vitest.describe('mf playbooks conformance', () => {
  Vitest.it.effect('list conforms', () =>
    withRoot('list', (root) =>
      Effect.promise(() =>
        conform({
          command: makeCommand(),
          args: ['list', '--dir', root],
          snapshot: snapshot('list'),
          program: 'mf playbooks',
        }),
      ),
    ),
  );

  Vitest.it.effect('verify conforms', () =>
    withRoot('verify', (root) =>
      Effect.promise(() =>
        conform({
          command: makeCommand(),
          args: ['verify', '--all', '--dir', root],
          snapshot: snapshot('verify'),
          program: 'mf playbooks',
        }),
      ),
    ),
  );

  Vitest.it.effect('list --source extension conforms', () =>
    withRoot('list-source', (root) =>
      Effect.promise(() =>
        conform({
          command: makeCommand(),
          args: ['list', '--source', 'extension', '--dir', root],
          snapshot: snapshot('list-source-extension'),
          program: 'mf playbooks',
        }),
      ),
    ),
  );

  Vitest.it.effect('list --name conforms', () =>
    withRoot('list-name', (root) =>
      Effect.promise(() =>
        conform({
          command: makeCommand(),
          args: ['list', '--name', 'a*', '--dir', root],
          snapshot: snapshot('list-name'),
          program: 'mf playbooks',
        }),
      ),
    ),
  );

  Vitest.it.effect('list --names-only conforms', () =>
    withRoot('list-names-only', (root) =>
      Effect.promise(() =>
        conform({
          command: makeCommand(),
          args: ['list', '--names-only', '--dir', root],
          snapshot: snapshot('list-names-only'),
          program: 'mf playbooks',
        }),
      ),
    ),
  );

  Vitest.it.effect('list --source with an unknown value conforms', () =>
    withRoot('list-source-invalid', (root) =>
      Effect.promise(() =>
        conform({
          command: makeCommand(),
          args: ['list', '--source', 'bogus', '--dir', root],
          snapshot: snapshot('list-source-invalid'),
          program: 'mf playbooks',
        }),
      ),
    ),
  );

  Vitest.it.effect('show --section conforms', () =>
    withGuideRoot((root) =>
      Effect.promise(() =>
        conform({
          command: makeCommand(),
          args: ['show', 'guide', '--section', 'Rules', '--dir', root],
          snapshot: snapshot('show-section'),
          program: 'mf playbooks',
        }),
      ),
    ),
  );

  Vitest.it.effect('show --section with a missing heading conforms', () =>
    withGuideRoot((root) =>
      Effect.promise(() =>
        conform({
          command: makeCommand(),
          args: ['show', 'guide', '--section', 'Nope', '--dir', root],
          snapshot: snapshot('show-section-missing'),
          program: 'mf playbooks',
        }),
      ),
    ),
  );
});
