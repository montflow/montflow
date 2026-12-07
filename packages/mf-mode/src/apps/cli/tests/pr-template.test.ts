import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Path } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import * as Pr from '../../../modules/pr/index.js';

Vitest.describe('PR template', () => {
  Vitest.it.effect('the repository PR template is the standard mf mode pr template prints', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const repo = path.resolve(import.meta.dirname, '../../../../../..');
      const file = yield* fs.readFileString(path.join(repo, '.github/pull_request_template.md'));
      Vitest.expect(file).toBe(Pr.template());
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
