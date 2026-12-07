import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import * as Prompts from '../index.js';

/**
 * The packaged skill restates the authoring rules for an agent. If either
 * surface loses the condition field or the earlier-controller rule, the two
 * disagree about what the verifier accepts — exactly the drift this guard
 * exists to catch.
 */
const readPackagedSkill = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const here = yield* path.fromFileUrl(new URL(import.meta.url));

  return yield* fs.readFileString(
    path.resolve(
      path.dirname(here),
      '..',
      '..',
      '..',
      '..',
      'skills',
      'mf-prompts-create',
      'SKILL.md',
    ),
  );
});

Vitest.describe('authoring rules and packaged skill', () => {
  Vitest.it.effect('both mention the condition field', () =>
    Effect.gen(function* () {
      const packagedSkill = yield* readPackagedSkill;

      for (const text of [Prompts.authoringRules(), packagedSkill]) {
        Vitest.expect(text).toContain('"when"');
        Vitest.expect(text).toMatch(/condition/iu);
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('both state the earlier-controller rule', () =>
    Effect.gen(function* () {
      const packagedSkill = yield* readPackagedSkill;

      for (const text of [Prompts.authoringRules(), packagedSkill]) {
        Vitest.expect(text).toMatch(/earlier/iu);
        Vitest.expect(text).toMatch(/controller/iu);
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('both show the guard alignment on the conditional child', () =>
    Effect.gen(function* () {
      const packagedSkill = yield* readPackagedSkill;

      for (const text of [Prompts.authoringRules(), packagedSkill]) {
        Vitest.expect(text).toMatch(/\{\{#if origin\}\}/u);
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('both list every variable kind and the confirm field rules', () =>
    Effect.gen(function* () {
      const packagedSkill = yield* readPackagedSkill;

      for (const text of [Prompts.authoringRules(), packagedSkill]) {
        for (const kind of ['"text"', '"textarea"', '"select"', '"confirm"']) {
          Vitest.expect(text).toContain(kind);
        }

        Vitest.expect(text.replaceAll('`', '').replace(/\s+/gu, ' ')).toContain(
          'no "options", "default", or "required"',
        );
        Vitest.expect(text).toMatch(/boolean question/iu);
      }
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
