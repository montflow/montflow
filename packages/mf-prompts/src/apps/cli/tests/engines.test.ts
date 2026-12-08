import { NodeServices } from '@effect/platform-node';
import { Effect, Exit, FileSystem, Layer, Path, Schema } from 'effect';
import * as Vitest from '@effect/vitest';
import * as Engines from '../engines.apps.module.js';
import * as Doctor from '../../doctor/index.js';
import { PromptStore } from '../../../services/index.js';

/**
 * Engines are the shared core both front ends sit on, so these tests are about
 * what a front end could otherwise get wrong: the engines must not leak UI or
 * argv.
 */

/** The file-backed store on the Node platform, so engine tests exercise the real filesystem path. */
const Live = Layer.provideMerge(PromptStore.Default, NodeServices.layer);

/** A throwaway repo root with the shipped skills installed, so gates pass. */
const readyRoot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-prompts-eng-' });
  yield* Doctor.runDoctor(root);

  return root;
});

/** A repo root with no installed skills, for gate cases. */
const bareRoot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.makeTempDirectoryScoped({ prefix: 'mf-prompts-eng-bare-' });
});

/** The on-disk shape of a prompt file, as a test writes it. */
interface PromptFileFields {
  readonly name: string;
  readonly description: string;
  readonly template: string;
  readonly variables: ReadonlyArray<{
    readonly name: string;
    readonly required?: boolean;
    readonly type?: 'text' | 'textarea' | 'select' | 'confirm';
    readonly options?: readonly string[];
    readonly when?: {
      readonly controller: string;
      readonly equals?: string;
      readonly truthy?: true;
    };
  }>;
  readonly skills: ReadonlyArray<string>;
  readonly model: string;
}

/** Write one prompt file into a repo root. */
const writePrompt = Effect.fnUntraced(function* (
  root: string,
  file: string,
  prompt: PromptFileFields,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = path.join(root, '.agents', '@montflow', 'prompts');
  yield* fs.makeDirectory(dir, { recursive: true });
  yield* fs.writeFileString(
    path.join(dir, file),
    `${Schema.encodeSync(Schema.fromJsonString(Schema.Unknown, { space: 2 }))(prompt)}\n`,
  );
});

/** Install one skill's SKILL.md, so the skills store exists with that skill. */
const installSkill = Effect.fnUntraced(function* (root: string, name: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const dir = path.join(root, '.agents', 'skills', name);
  yield* fs.makeDirectory(dir, { recursive: true });
  yield* fs.writeFileString(path.join(dir, 'SKILL.md'), `# ${name}\n`);
});

Vitest.describe('Engines.keyValues', () => {
  Vitest.it('collects bare, --set, and --set= forms', () => {
    Vitest.expect(Engines.keyValues(['a=1', '--set', 'b=2', '--set=c=3'])).toStrictEqual({
      a: '1',
      b: '2',
      c: '3',
    });
  });

  Vitest.it('keeps an empty value rather than dropping it', () => {
    Vitest.expect(Engines.keyValues(['a='])).toStrictEqual({ a: '' });
  });

  Vitest.it('lets the first occurrence win, so a later token cannot shadow it', () => {
    Vitest.expect(Engines.keyValues(['a=1', 'a=2'])).toStrictEqual({ a: '1' });
  });

  Vitest.it('keeps spaces after the first =', () => {
    Vitest.expect(Engines.keyValues(['a=one two'])).toStrictEqual({ a: 'one two' });
  });
});

Vitest.describe('Engines.parseVariableSpec', () => {
  Vitest.it('defaults a bare name to required with no default', () => {
    Vitest.expect(Engines.parseVariableSpec('files').pipe(Effect.runSync)).toMatchObject({
      name: 'files',
      label: 'files',
      required: true,
      default: '',
    });
  });

  Vitest.it('reads o as optional', () => {
    Vitest.expect(Engines.parseVariableSpec('x:o').pipe(Effect.runSync)).toMatchObject({
      required: false,
    });
  });

  Vitest.it('reads d= as a default, which also makes the variable optional', () => {
    Vitest.expect(Engines.parseVariableSpec('x:d=v').pipe(Effect.runSync)).toMatchObject({
      required: false,
      default: 'v',
    });
  });

  Vitest.it('accepts the flags in either order', () => {
    Vitest.expect(Engines.parseVariableSpec('x:od=v').pipe(Effect.runSync)).toMatchObject({
      required: false,
      default: 'v',
    });
  });

  Vitest.it('rejects a name that is not a legal flat segment', () => {
    Vitest.expect(
      Engines.parseVariableSpec('my-var').pipe(Effect.runSyncExit, Exit.isFailure),
    ).toBe(true);
  });
});

const seed = (root: string) =>
  writePrompt(root, 'audit.json', {
    name: 'audit',
    description: 'Audits.',
    template: 'Audit {{files}}{{#if scope}} in {{scope}}{{else}} everywhere{{/if}}',
    variables: [{ name: 'files' }, { name: 'scope', required: false }],
    skills: [],
    model: '',
  });

Vitest.describe('Engines over the store', () => {
  Vitest.it.effect('lists, loads, verifies, and renders', () =>
    Effect.gen(function* () {
      const root = yield* readyRoot;
      yield* seed(root);
      const scope = { cwd: root };
      Vitest.expect((yield* Engines.list(scope)).map((entry) => entry.prompt.name)).toStrictEqual([
        'audit',
      ]);
      Vitest.expect((yield* Engines.load(scope, 'audit')).description).toBe('Audits.');
      Vitest.expect((yield* Engines.verify(scope, 'audit')).valid).toBe(true);
      Vitest.expect(yield* Engines.render(scope, 'audit', { files: 'src/' })).toContain(
        'everywhere',
      );
    }).pipe(Effect.scoped, Effect.provide(Live)),
  );

  Vitest.it.effect('resolves declared skills, warning on a miss and erroring under strict', () =>
    Effect.gen(function* () {
      const root = yield* bareRoot;
      yield* writePrompt(root, 'audit.json', {
        name: 'audit',
        description: 'Audits.',
        template: 'Audit {{files}}',
        variables: [{ name: 'files' }],
        skills: ['effect', 'missing-skill'],
        model: '',
      });

      // No skills store at all: silent, and never a false "not installed".
      const bare = yield* Engines.verify({ cwd: root }, 'audit');
      Vitest.expect(bare.valid).toBe(true);
      Vitest.expect(bare.issues).toStrictEqual([]);

      // Store exists with `effect` only: `missing-skill` is a named warning.
      yield* installSkill(root, 'effect');
      const warned = yield* Engines.verify({ cwd: root }, 'audit');
      Vitest.expect(warned.valid).toBe(true);
      const miss = warned.issues.find((issue) => issue.field === 'skills');
      Vitest.expect(miss?.message).toContain("'missing-skill'");
      Vitest.expect(miss?.severity).toBe('warning');

      // Strict promotes it to an error, so the gate fails.
      const strict = yield* Engines.verify({ cwd: root }, 'audit', { strict: true });
      Vitest.expect(strict.valid).toBe(false);
      Vitest.expect(strict.issues[0]?.severity).toBe('error');
    }).pipe(Effect.scoped, Effect.provide(Live)),
  );

  Vitest.it.effect('counts warnings apart from issues in the whole-store summary', () =>
    Effect.gen(function* () {
      const root = yield* bareRoot;
      yield* writePrompt(root, 'audit.json', {
        name: 'audit',
        description: 'Audits.',
        template: 'Audit {{files}}',
        variables: [{ name: 'files' }],
        skills: ['effect', 'missing-skill'],
        model: '',
      });
      yield* installSkill(root, 'effect');

      const report = yield* Engines.verifyAll({ cwd: root });
      Vitest.expect(report.issueCount).toBe(0);
      Vitest.expect(report.warningCount).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(Live)),
  );

  Vitest.it.effect('marks a valid prompt that only warns, so list --status valid shows it', () =>
    Effect.gen(function* () {
      const root = yield* bareRoot;
      yield* writePrompt(root, 'audit.json', {
        name: 'audit',
        description: 'Audits.',
        template: 'Audit {{files}}',
        variables: [{ name: 'files' }],
        skills: ['effect', 'missing-skill'],
        model: '',
      });
      yield* installSkill(root, 'effect');

      const entries = yield* Engines.list({ cwd: root }, { status: 'valid' });
      Vitest.expect(entries.map((entry) => entry.prompt.name)).toStrictEqual(['audit']);
      Vitest.expect(entries[0]?.warningCount).toBe(1);
    }).pipe(Effect.scoped, Effect.provide(Live)),
  );

  Vitest.it.effect('renders the then branch when the optional value is supplied', () =>
    Effect.gen(function* () {
      const root = yield* readyRoot;
      yield* seed(root);
      const text = yield* Engines.render({ cwd: root }, 'audit', { files: 'src/', scope: 'core' });
      Vitest.expect(text).toContain('in core');
    }).pipe(Effect.scoped, Effect.provide(Live)),
  );

  Vitest.it.effect('refuses to render with a required value missing', () =>
    Effect.gen(function* () {
      const root = yield* readyRoot;
      yield* seed(root);
      const error = yield* Engines.render({ cwd: root }, 'audit', {}).pipe(Effect.flip);
      Vitest.expect(error).toContain('files');
    }).pipe(Effect.scoped, Effect.provide(Live)),
  );

  Vitest.it.effect('refuses to render the same malformed prompt execute refuses', () =>
    Effect.gen(function* () {
      const root = yield* readyRoot;
      yield* writePrompt(root, 'audit.json', {
        name: 'audit',
        description: 'Audits.',
        template: '{{isolated}}{{#if origin}}O={{origin}}{{/if}}',
        variables: [
          { name: 'isolated', type: 'select', options: ['yes', 'no'] },
          { name: 'origin', when: { controller: 'isolated' } },
        ],
        skills: [],
        model: '',
      });
      const values = { isolated: 'no', origin: 'stale' };
      const renderError = yield* Engines.render({ cwd: root }, 'audit', values).pipe(Effect.flip);
      Vitest.expect(renderError).toContain('must carry exactly one');
      Vitest.expect(renderError).toContain('verify');

      const plan = yield* Engines.plan({ cwd: root, model: 'p/m', values }, 'audit');
      Vitest.expect(plan.ok).toBe(false);

      if (plan.ok) return;
      Vitest.expect(plan.problem).toBe('invalid-prompt');
      Vitest.expect(plan.message).toContain('must carry exactly one');
    }).pipe(Effect.scoped, Effect.provide(Live)),
  );

  Vitest.it.effect('fails with a slug hint for an invalid name', () =>
    Effect.gen(function* () {
      const root = yield* readyRoot;
      const error = yield* Engines.load({ cwd: root }, 'Bad Name').pipe(Effect.flip);
      Vitest.expect(error).toContain('kebab-case slug');
    }).pipe(Effect.scoped, Effect.provide(Live)),
  );

  Vitest.it.effect('fails with a list hint for an unknown name', () =>
    Effect.gen(function* () {
      const root = yield* readyRoot;
      const error = yield* Engines.load({ cwd: root }, 'nope').pipe(Effect.flip);
      Vitest.expect(error).toContain('Unknown prompt');
      Vitest.expect(error).toContain('list');
    }).pipe(Effect.scoped, Effect.provide(Live)),
  );

  Vitest.it.effect('round-trips create then modify, keeping absent fields', () =>
    Effect.gen(function* () {
      const root = yield* readyRoot;

      const created = yield* Engines.create({
        cwd: root,
        name: 'note',
        template: 'Note about {{topic}}',
        description: 'A note.',
        variables: ['topic'],
      });

      Vitest.expect(created.variables.map((entry) => entry.name)).toStrictEqual(['topic']);

      const updated = yield* Engines.modify({
        cwd: root,
        name: 'note',
        template: 'Note: {{topic}}',
      });

      // `description` was not passed, so the stored value must survive.
      Vitest.expect(updated.description).toBe('A note.');
      Vitest.expect(updated.template).toBe('Note: {{topic}}');
    }).pipe(Effect.scoped, Effect.provide(Live)),
  );

  Vitest.it.effect('rejects a create with an invalid name or empty template', () =>
    Effect.gen(function* () {
      const root = yield* readyRoot;

      const badName = yield* Engines.create({
        cwd: root,
        name: 'Bad Name',
        template: 'x',
      }).pipe(Effect.flip);

      Vitest.expect(badName).toContain('kebab-case');

      const blank = yield* Engines.create({ cwd: root, name: 'ok', template: '  ' }).pipe(
        Effect.flip,
      );

      Vitest.expect(blank).toContain('non-empty');
    }).pipe(Effect.scoped, Effect.provide(Live)),
  );

  Vitest.it.effect('blocks execution when the skills are absent, naming the repair', () =>
    Effect.gen(function* () {
      const root = yield* bareRoot;
      yield* seed(root);

      const error = yield* Engines.plan(
        { cwd: root, model: 'p/m', values: { files: 'src/' } },
        'audit',
      ).pipe(Effect.flip);

      Vitest.expect(error).toContain('Prompts skills are not ready');
      Vitest.expect(error).toContain('/mf-prompts doctor');
    }).pipe(Effect.scoped, Effect.provide(Live)),
  );

  Vitest.it.effect('threads the caller invocation into a refusal', () =>
    Effect.gen(function* () {
      const root = yield* readyRoot;
      yield* seed(root);

      const blocked = yield* Engines.plan(
        { cwd: root, model: 'p/m', invocation: 'mf prompts execute' },
        'audit',
      );

      Vitest.expect(blocked.ok).toBe(false);

      if (blocked.ok) return;
      Vitest.expect(blocked.message).toContain("mf prompts execute 'audit'");
      Vitest.expect(blocked.message).not.toContain('/mf-prompts');
    }).pipe(Effect.scoped, Effect.provide(Live)),
  );
});
