import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import * as SkillStore from '../index.js';

/** One fixture skill file under the temp store. */
interface Fixture {
  readonly id: string;
  readonly raw: string;
}

const file = (name: string, description: string): string =>
  `---\nname: ${name}\ndescription: ${description}\n---\n\nBody for ${name}.\n`;

/**
 * Build a temp workspace root holding the fixture skills, run `use`,
 * then remove the root on every exit path.
 * @param fixtures - skill files to write
 * @param use - work receiving the temp root
 * @returns the work result
 */
const withStore = <A, E>(
  fixtures: ReadonlyArray<Fixture>,
  use: (root: string) => Effect.Effect<A, E, SkillStore.StoreServices>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'skills-store-' });
    yield* Effect.forEach(
      fixtures,
      (fixture) => {
        const dir = path.join(root, '.agents', 'skills', fixture.id);

        return fs
          .makeDirectory(dir, { recursive: true })
          .pipe(Effect.andThen(fs.writeFileString(path.join(dir, 'SKILL.md'), fixture.raw)));
      },
      { discard: true },
    );

    return yield* use(root);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

Vitest.describe('SkillStore.list', () => {
  Vitest.it.effect('lists rows sorted by name and skips malformed files', () =>
    withStore(
      [
        { id: 'beta', raw: file('beta', 'Second.') },
        { id: 'alpha', raw: file('alpha', 'First.') },
        { id: 'broken', raw: '# No frontmatter here.\n' },
      ],
      (root) =>
        Effect.gen(function* () {
          const skills = yield* SkillStore.list(root);
          Vitest.expect(skills.map((skill) => skill.id)).toStrictEqual(['alpha', 'beta']);
          Vitest.expect(skills[0]?.body).toBe('Body for alpha.');
        }),
    ),
  );

  Vitest.it.effect('reads a missing store as empty', () =>
    withStore([], (root) =>
      Effect.gen(function* () {
        const path = yield* Path.Path;
        const skills = yield* SkillStore.list(path.join(root, 'elsewhere'));
        Vitest.expect(skills).toStrictEqual([]);
      }),
    ),
  );

  Vitest.it.effect('falls back to the directory name when name is blank', () =>
    withStore([{ id: 'nameless', raw: '---\ndescription: No name.\n---\n\nBody.\n' }], (root) =>
      Effect.gen(function* () {
        const skills = yield* SkillStore.list(root);
        Vitest.expect(skills.map((skill) => skill.name)).toStrictEqual(['nameless']);
      }),
    ),
  );
});
