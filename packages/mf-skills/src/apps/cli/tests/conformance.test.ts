import { NodeServices } from '@effect/platform-node';
import { conform, MODES, type Mode } from '@montflow/cli/testing';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import * as Doctor from '../../doctor/index.js';
import * as Engines from '../engines.apps.module.js';
import { makeCommand } from '../index.js';

/**
 * Every record-printing `mf skills` command, run in each output mode against
 * a stored snapshot. Roots are relative to the package (the test cwd) so the
 * argv each snapshot records is the same on every machine.
 */

/** A body in the conventional three-section layout. */
const BODY = '# When To Use\n\ndemo.\n\n# Pipeline\n\n1. do it.\n\n# Reference\n\n- none.\n';

const put = (root: string, relative: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(root, relative);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });
    yield* fs.writeFileString(file, text);
  });

/** A fresh root at a fixed relative path, removed when the test ends. */
const withRoot = <A, E, R>(name: string, use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = `node_modules/.cache/mf-skills-conformance/${name}`;
    yield* fs.remove(root, { recursive: true, force: true });
    yield* fs.makeDirectory(root, { recursive: true });

    return yield* use(root).pipe(
      Effect.ensuring(
        fs
          .remove(root, { recursive: true, force: true })
          .pipe(Effect.ignore({ log: 'Warn', message: 'conformance: cannot remove fixture root' })),
      ),
    );
  }).pipe(Effect.provide(NodeServices.layer));

/** One verifying montflow skill, one that fails, and one generic skill with groups. */
const seedStore = (root: string) =>
  Effect.gen(function* () {
    yield* Engines.create(
      { cwd: root, dir: root },
      {
        name: 'mf-good',
        description: 'A skill that verifies clean.',
        body: BODY,
        author: undefined,
        version: undefined,
        license: undefined,
        groups: ['testing'],
        dependencies: ['helper'],
      },
    );
    yield* put(
      root,
      '.agents/skills/mf-bad/SKILL.md',
      '---\nname: mf-bad\ndescription: A skill missing the required sections.\n---\n\nno sections here\n',
    );
    yield* put(
      root,
      '.agents/skills/helper/SKILL.md',
      '---\nname: helper\ndescription: A generic helper skill.\n---\n\n# When To Use\n\nBody.\n',
    );
  });

/** A minimal SKILL.md, with optional extra frontmatter lines. */
const skill = (name: string, extra = '') =>
  `---\nname: ${name}\ndescription: ${name} skill.\n${extra}---\n\n# When To Use\n\nBody.\n`;

const snapshot = (name: string): string =>
  new URL(`./snapshots/${name}.json`, import.meta.url).pathname;

const run = (name: string, args: ReadonlyArray<string>, modes: ReadonlyArray<Mode> = MODES) =>
  Effect.promise(() =>
    conform({
      command: makeCommand(),
      args,
      snapshot: snapshot(name),
      program: 'mf skills',
      modes,
    }),
  );

Vitest.describe('mf skills conformance', () => {
  Vitest.it.effect('list conforms', () =>
    withRoot('list', (root) =>
      seedStore(root).pipe(Effect.andThen(run('list', ['list', '--dir', root]))),
    ),
  );

  Vitest.it.effect('list --name conforms', () =>
    withRoot('list-name', (root) =>
      seedStore(root).pipe(
        Effect.andThen(run('list-name', ['list', '--name', 'mf-*', '--dir', root])),
      ),
    ),
  );

  Vitest.it.effect('list --names-only conforms', () =>
    withRoot('list-names-only', (root) =>
      seedStore(root).pipe(
        Effect.andThen(run('list-names-only', ['list', '--names-only', '--dir', root])),
      ),
    ),
  );

  Vitest.it.effect('list --names-only with --fields is a usage error', () =>
    withRoot('list-names-only-clash', (root) =>
      seedStore(root).pipe(
        Effect.andThen(
          run(
            'list-names-only-clash',
            ['list', '--names-only', '--fields', 'name', '--dir', root],
            ['agent'],
          ),
        ),
      ),
    ),
  );

  Vitest.it.effect(
    'doctor --check --name --names-only conforms',
    () =>
      withRoot('doctor-names-only', (root) =>
        run(
          'doctor-names-only',
          ['doctor', '--check', '--name', 'mf-skills-s*', '--names-only', '--dir', root],
          ['agent', 'json', 'human', 'count'],
        ),
      ),
    30_000,
  );

  Vitest.it.effect(
    'doctor --check --status stale conforms',
    () =>
      withRoot('doctor-status', (root) =>
        // Install every shipped skill, then edit one: that one reads as stale.
        Doctor.runDoctor(root, { invocation: 'mf skills doctor' }).pipe(
          Effect.andThen(
            put(root, '.agents/skills/mf-skills-create/SKILL.md', 'an outdated copy\n'),
          ),
          Effect.andThen(
            run(
              'doctor-status',
              ['doctor', '--check', '--status', 'stale', '--dir', root],
              ['agent', 'json', 'human', 'count'],
            ),
          ),
        ),
      ),
    30_000,
  );

  Vitest.it.effect(
    'doctor --check --status ok conforms',
    () =>
      withRoot('doctor-status-ok', (root) =>
        Doctor.runDoctor(root, { invocation: 'mf skills doctor' }).pipe(
          Effect.andThen(
            run(
              'doctor-status-ok',
              ['doctor', '--check', '--status', 'ok', '--dir', root],
              ['agent', 'json', 'count'],
            ),
          ),
        ),
      ),
    30_000,
  );

  Vitest.it.effect(
    'doctor --status with an unknown value is a usage error',
    () =>
      withRoot('doctor-status-bogus', (root) =>
        run(
          'doctor-status-bogus',
          ['doctor', '--check', '--status', 'bogus', '--dir', root],
          ['agent'],
        ),
      ),
    30_000,
  );

  Vitest.it.effect('verify conforms', () =>
    withRoot('verify', (root) =>
      seedStore(root).pipe(Effect.andThen(run('verify', ['verify', '--dir', root]))),
    ),
  );

  Vitest.it.effect(
    'doctor --check conforms',
    () =>
      withRoot('doctor', (root) =>
        // `--verbose` adds `source`, the absolute payload path on this machine.
        run('doctor', ['doctor', '--check', '--dir', root], ['agent', 'json', 'human', 'count']),
      ),
    30_000,
  );

  Vitest.it.effect('show --section conforms', () =>
    withRoot('show-section', (root) =>
      seedStore(root).pipe(
        Effect.andThen(
          run(
            'show-section',
            ['show', 'mf-good', '--section', 'pipeline', '--dir', root],
            ['agent'],
          ),
        ),
      ),
    ),
  );

  Vitest.it.effect('show --section with a missing heading is a check failure', () =>
    withRoot('show-section-missing', (root) =>
      seedStore(root).pipe(
        Effect.andThen(
          run(
            'show-section-missing',
            ['show', 'mf-good', '--section', 'Nope', '--dir', root],
            ['agent'],
          ),
        ),
      ),
    ),
  );

  Vitest.it.effect(
    'sync --check conforms',
    () =>
      withRoot('sync', (root) =>
        Effect.gen(function* () {
          const checkout = `${root}/checkout`;
          const workspace = `${root}/workspace`;
          yield* put(checkout, '.agents/skills/alpha/SKILL.md', skill('alpha'));
          yield* put(checkout, '.agents/skills/beta/SKILL.md', skill('beta'));
          yield* put(checkout, '.agents/skills/beta/CHANGELOG.md', '# beta\n');
          yield* put(
            checkout,
            '.agents/skills/secret/SKILL.md',
            skill('secret', 'metadata:\n  internal: true\n'),
          );
          yield* put(workspace, '.agents/skills/beta/SKILL.md', skill('beta', 'version: 0\n'));
          yield* put(workspace, '.agents/skills/beta/CHANGELOG.md', '# beta\n');

          yield* run('sync', ['sync', '--source', checkout, '--target', workspace, '--check']);
        }),
      ),
    30_000,
  );
});
