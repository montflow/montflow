import { NodeServices } from '@effect/platform-node';
import type { StoreServices } from '../../../modules/skill-store/index.js';
import { Effect } from 'effect';
import * as Vitest from '@effect/vitest';
import * as Interactive from '../index.js';
import * as Skill from '../../../modules/skill/index.js';

const scriptedUi = (answers: {
  readonly selects?: ReadonlyArray<string | undefined>;
  readonly notifies?: Array<string>;
  readonly options?: Array<ReadonlyArray<string>>;
}): Interactive.InteractiveUi => {
  let si = 0;

  return {
    select: (_title, choices) => {
      answers.options?.push(choices);

      return Promise.resolve(answers.selects?.[si++]);
    },
    confirm: () => Promise.resolve(false),
    input: () => Promise.resolve(undefined),
    notify: (message) => {
      answers.notifies?.push(message);
    },
  };
};

const skillInput = (id: string, dependencies: ReadonlyArray<string> = []) => ({
  id,
  name: id,
  description: `${id} description.`,
  groups: [],
  dependencies: [...dependencies],
  body: `${id} body.`,
});

const required = ['mf-skills-create'];

/** `it.effect` with the platform services the skill store reads through. */
const itEffect = <A, E>(
  name: string,
  self: () => Effect.Effect<A, E, StoreServices>,
  timeout?: number,
) => Vitest.it.effect(name, () => self().pipe(Effect.provide(NodeServices.layer)), timeout);

Vitest.describe('Interactive.ensureRequirements', () => {
  itEffect('returns installed skills with dependencies first', () =>
    Effect.gen(function* () {
      const authoring = yield* Skill.decodeUnknown(
        skillInput('mf-skills-create', ['executing-skills']),
      );

      const executing = yield* Skill.decodeUnknown(skillInput('executing-skills'));
      const ui = scriptedUi({ selects: ['Continue with checked skills'] });

      const store: Interactive.SkillStore = {
        list: () => Effect.succeed([authoring, executing]),
        save: () => Effect.sync(() => {}),
        delete: () => Effect.fail('unused'),
        readRaw: () => Effect.fail('unused'),
      };

      const injected = yield* Interactive.ensureRequirements(
        ui,
        store,
        () => Effect.fail('installer should not run'),
        required,
        'agentic skill creation',
      );

      Vitest.expect(injected.map((skill) => skill.id)).toStrictEqual([
        'executing-skills',
        'mf-skills-create',
      ]);
    }),
  );

  itEffect('unchecking skips injection', () =>
    Effect.gen(function* () {
      const authoring = yield* Skill.decodeUnknown(skillInput('mf-skills-create'));

      const ui = scriptedUi({
        selects: ['✓ mf-skills-create — installed, will inject', 'Continue with checked skills'],
      });

      const store: Interactive.SkillStore = {
        list: () => Effect.succeed([authoring]),
        save: () => Effect.sync(() => {}),
        delete: () => Effect.fail('unused'),
        readRaw: () => Effect.fail('unused'),
      };

      const injected = yield* Interactive.ensureRequirements(
        ui,
        store,
        () => Effect.fail('installer should not run'),
        required,
        'agentic skill creation',
      );

      Vitest.expect(injected).toStrictEqual([]);
    }),
  );

  itEffect('installs missing skills before continuing', () =>
    Effect.gen(function* () {
      const authoring = yield* Skill.decodeUnknown(skillInput('mf-skills-create'));
      const installed: Array<Skill.Skill> = [];
      const installedNames: Array<ReadonlyArray<string>> = [];
      const notifies: Array<string> = [];

      const ui = scriptedUi({
        selects: ['Install missing skills', 'Continue with checked skills'],
        notifies,
      });

      const store: Interactive.SkillStore = {
        list: () => Effect.succeed([...installed]),
        save: () => Effect.sync(() => {}),
        delete: () => Effect.fail('unused'),
        readRaw: () => Effect.fail('unused'),
      };

      const injected = yield* Interactive.ensureRequirements(
        ui,
        store,
        (names) =>
          Effect.sync(() => {
            installedNames.push(names);
            installed.push(authoring);
          }),
        required,
        'agentic skill creation',
      );

      Vitest.expect(installedNames).toStrictEqual([['mf-skills-create']]);
      Vitest.expect(injected.map((skill) => skill.id)).toStrictEqual(['mf-skills-create']);
      Vitest.expect(notifies).toStrictEqual(['Installed mf-skills-create.']);
    }),
  );

  itEffect('picking a missing skill hints at install, then continues without it', () =>
    Effect.gen(function* () {
      const notifies: Array<string> = [];

      const ui = scriptedUi({
        selects: ['✗ mf-skills-create — not installed', 'Continue with checked skills'],
        notifies,
      });

      const store: Interactive.SkillStore = {
        list: () => Effect.succeed([]),
        save: () => Effect.sync(() => {}),
        delete: () => Effect.fail('unused'),
        readRaw: () => Effect.fail('unused'),
      };

      const injected = yield* Interactive.ensureRequirements(
        ui,
        store,
        () => Effect.fail('installer should not run'),
        required,
        'agentic skill creation',
      );

      Vitest.expect(injected).toStrictEqual([]);
      Vitest.expect(notifies).toStrictEqual([
        "'mf-skills-create' is not installed — install missing skills first.",
      ]);
    }),
  );

  itEffect('lists continue first so one keystroke keeps going', () =>
    Effect.gen(function* () {
      const options: Array<ReadonlyArray<string>> = [];

      const ui = scriptedUi({
        selects: ['Continue with checked skills'],
        options,
      });

      const store: Interactive.SkillStore = {
        list: () => Effect.succeed([]),
        save: () => Effect.sync(() => {}),
        delete: () => Effect.fail('unused'),
        readRaw: () => Effect.fail('unused'),
      };

      yield* Interactive.ensureRequirements(
        ui,
        store,
        () => Effect.fail('installer should not run'),
        required,
        'agentic skill creation',
      );
      Vitest.expect(options).toStrictEqual([
        [
          'Continue with checked skills',
          '✗ mf-skills-create — not installed',
          'Install missing skills',
        ],
      ]);
    }),
  );

  itEffect('fails with cancellation when the dialog is dismissed', () =>
    Effect.gen(function* () {
      const ui = scriptedUi({ selects: [undefined] });

      const store: Interactive.SkillStore = {
        list: () => Effect.succeed([]),
        save: () => Effect.sync(() => {}),
        delete: () => Effect.fail('unused'),
        readRaw: () => Effect.fail('unused'),
      };

      const error = yield* Interactive.ensureRequirements(
        ui,
        store,
        () => Effect.fail('installer should not run'),
        required,
        'agentic skill creation',
      ).pipe(Effect.flip);

      Vitest.expect(error).toBe('Cancelled.');
    }),
  );
});
