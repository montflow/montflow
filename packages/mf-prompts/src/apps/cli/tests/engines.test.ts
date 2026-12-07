import { NodeServices } from '@effect/platform-node';
import { Effect, Exit, FileSystem, Layer, Path, Schema } from 'effect';
import * as Vitest from '@effect/vitest';
import * as Engines from '../engines.apps.module.js';
import * as Renderers from '../renderers.apps.module.js';
import * as Doctor from '../../doctor/index.js';
import { PromptStore } from '../../../services/index.js';
import * as Prompts from '../../../modules/prompts/index.js';

/**
 * Engines and renderers are the shared core both front ends sit on, so these
 * tests are about the two things a front end could otherwise get wrong: the
 * engines must not leak UI or argv, and the renderers must honour the token
 * contract.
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

/** A prompt with one required and one optional variable, declared explicitly. */
const auditPrompt = (): Prompts.Prompt =>
  Prompts.make(
    'audit',
    'Audit {{files}}{{#if scope}} in {{scope}}{{else}} everywhere{{/if}}',
    'Audits.',
    '',
    [
      Prompts.requiredVariable('files'),
      new Prompts.Variable({
        name: 'scope',
        label: 'scope',
        description: '',
        type: 'text',
        required: false,
        default: '',
      }),
    ],
  );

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

Vitest.describe('Renderers.list', () => {
  const prompt = auditPrompt();

  Vitest.it('prints names only by default', () => {
    Vitest.expect(Renderers.list([{ prompt, warningCount: 0 }])).toBe('audit');
  });

  Vitest.it('marks an entry whose only findings are advisory', () => {
    Vitest.expect(Renderers.list([{ prompt, warningCount: 1 }])).toBe('audit (1 warning)');
  });

  Vitest.it('adds description, model, and a variable count when verbose', () => {
    const text = Renderers.list([{ prompt, warningCount: 0 }], { verbose: true });
    Vitest.expect(text).toContain('Audits.');
    Vitest.expect(text).toContain('model: (none)');
    Vitest.expect(text).toContain('variables: 2 (1 required)');
  });

  Vitest.it('hints at the create command when the store is empty', () => {
    Vitest.expect(Renderers.list([])).toContain('mf prompts create');
  });

  Vitest.it('keeps every lean line present in a verbose run', () => {
    const entries = [
      { prompt, warningCount: 0 },
      { prompt: Prompts.make('other', 'Other.', 'Another.'), warningCount: 1 },
    ];

    const lean = Renderers.list(entries).split('\n');
    const verbose = Renderers.list(entries, { verbose: true });

    for (const line of lean) Vitest.expect(verbose).toContain(line);
  });
});

Vitest.describe('Renderers.verify', () => {
  const ok = { valid: true, issues: [] } as const;

  Vitest.it('confirms a clean file in one line', () => {
    Vitest.expect(Renderers.verify('audit', ok)).toBe("✓ 'audit' matches the standard format.");
  });

  Vitest.it('adds the checked path only when verbose', () => {
    Vitest.expect(Renderers.verify('audit', ok, { verbose: true })).toContain('audit.json');
    Vitest.expect(Renderers.verify('audit', ok, { verbose: false })).not.toContain('audit.json');
  });

  Vitest.it('never withholds an issue, in either mode', () => {
    const bad = { valid: false, issues: [{ field: 'template' as const, message: 'Bad.' }] };

    for (const verbose of [false, true]) {
      Vitest.expect(Renderers.verify('audit', bad, { verbose })).toContain('Bad.');
    }
  });
});

Vitest.describe('Renderers', () => {
  Vitest.it('emits no ANSI escapes, since agents read this verbatim', () => {
    const text = Renderers.list([{ prompt: auditPrompt(), warningCount: 1 }], { verbose: true });
    // oxlint-disable-next-line no-control-regex -- asserting the absence of escapes is the point.
    Vitest.expect(/\[/u.test(text)).toBe(false);
  });

  Vitest.it('uses the caller invocation in the gate message', () => {
    const result: Doctor.DoctorResult = {
      status: 'drifted',
      healthy: false,
      message: '',
      skills: [{ name: 'a', status: 'missing', source: '', target: '', detail: 'not installed' }],
    };

    Vitest.expect(Renderers.gate(result)).toContain('/mf-prompts doctor');
    Vitest.expect(Renderers.gate(result, 'mf prompts doctor')).toContain('mf prompts doctor');
  });
});

Vitest.describe('Engines over the store', () => {
  const seed = (root: string) =>
    writePrompt(root, 'audit.json', {
      name: 'audit',
      description: 'Audits.',
      template: 'Audit {{files}}{{#if scope}} in {{scope}}{{else}} everywhere{{/if}}',
      variables: [{ name: 'files' }, { name: 'scope', required: false }],
      skills: [],
      model: '',
    });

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
      Vitest.expect(Renderers.verifyAll(report)).toContain(
        '1 prompt \u00b7 0 issues \u00b7 1 warning',
      );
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
      Vitest.expect(Renderers.list(entries)).toBe('audit (1 warning)');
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
