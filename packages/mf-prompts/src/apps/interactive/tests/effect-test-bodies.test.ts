import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';

/**
 * `@effect/vitest` only runs an `Effect` body when it is registered through
 * `it.effect`. Registered with plain `it`, the returned `Effect` is not
 * thenable, so vitest treats the body as a synchronous test that returns a
 * value and never executes it — the test passes while asserting nothing. That
 * is silent lost coverage, so the shape is guarded mechanically here rather
 * than by review.
 */

/** Directories, relative to the repo root, whose suites must use `it.effect` for Effect bodies. */
const GUARDED_DIRS = ['packages/mf-prompts/src'] as const;

/** An `it` registration whose body returns an `Effect`, i.e. never runs. */
const PLAIN_IT_WITH_EFFECT_BODY =
  /\b(?:Vitest\.)?it\(\s*(?:'[^'\n]*'|"[^"\n]*"|`[^`\n]*`)\s*,\s*(?:\(\s*\)|[A-Za-z_$][\w$]*)\s*=>\s*Effect\./u;

Vitest.describe('Effect test registration', () => {
  Vitest.it.effect.each(GUARDED_DIRS)('%s: registers every Effect body with it.effect', (guarded) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const here = yield* path.fromFileUrl(new URL(import.meta.url));
      const repoRoot = path.resolve(path.dirname(here), '..', '..', '..', '..', '..', '..');
      const dir = path.join(repoRoot, guarded);
      const offenders: Array<string> = [];

      for (const entry of yield* fs.readDirectory(dir, { recursive: true })) {
        if (!entry.endsWith('.test.ts')) continue;

        const file = path.join(dir, entry);

        if (PLAIN_IT_WITH_EFFECT_BODY.test(yield* fs.readFileString(file))) offenders.push(file);
      }

      Vitest.expect(offenders).toStrictEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
