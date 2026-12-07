import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import { listSkills } from '../tui.js';

Vitest.describe('listSkills', () => {
  Vitest.it.effect('does not list a symlink to a skill directory', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-skills-tui-' });
      const target = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-skills-tui-target-' });
      const skills = path.join(directory, '.agents', 'skills');
      yield* fs.makeDirectory(path.join(skills, 'effect'), { recursive: true });
      yield* fs.symlink(target, path.join(skills, 'linked'));

      const listed = yield* listSkills(directory);
      Vitest.expect(listed).toStrictEqual(['effect']);
    }).pipe(Effect.provide(NodeServices.layer), Effect.scoped),
  );
});
