import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path } from 'effect';
import * as Engines from '../engines.apps.module.js';
import * as Rows from '../rows.apps.module.js';

/** A throwaway workspace root, removed when the test's scope closes. */
const freshRoot = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;

  return yield* fs.makeTempDirectoryScoped({ prefix: 'mf-skills-eng-' });
});

/** Writes raw `SKILL.md` text under `<root>/.agents/skills/<name>/`, creating the directory. */
const writeRaw = (root: string, name: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = path.join(root, '.agents', 'skills', name);
    yield* fs.makeDirectory(dir, { recursive: true });
    yield* fs.writeFileString(path.join(dir, 'SKILL.md'), text);
  });

/** Reads the raw `SKILL.md` text stored for a skill. */
const readRaw = (root: string, name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    return yield* fs.readFileString(path.join(root, '.agents', 'skills', name, 'SKILL.md'));
  });

/** A body in the conventional three-section layout. */
const BODY = '# When To Use\n\ndemo.\n\n# Pipeline\n\n1. do it.\n\n# Reference\n\n- none.\n';

Vitest.describe('Engines.create', () => {
  Vitest.it.effect('writes a SKILL.md that verifies clean, filling id/author/version', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;

      const skill = yield* Engines.create(
        { cwd: root },
        {
          name: 'mf-demo-skill',
          description: 'A demo skill used in tests.',
          body: BODY,
          author: undefined,
          version: undefined,
          license: undefined,
          groups: ['testing'],
          dependencies: [],
        },
      );

      Vitest.expect(skill.id).toBe('mf-demo-skill');
      Vitest.expect(skill.skillId).toMatch(/^[0-9a-f]{16}$/);
      Vitest.expect(skill.author).toBe('montflow');
      Vitest.expect(skill.version).toBe('1.0.0');
      Vitest.expect(skill.license).toBe('MIT');

      const raw = yield* readRaw(root, 'mf-demo-skill');

      Vitest.expect(raw).toContain('id: ');
      Vitest.expect(raw).toContain('author: montflow');
      Vitest.expect(raw).toContain('version: 1.0.0');

      const report = yield* Engines.verify({ cwd: root }, 'mf-demo-skill');
      Vitest.expect(report.valid).toBe(true);
      Vitest.expect(report.issueCount).toBe(0);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('rejects a non-slug name', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;

      const error = yield* Engines.create(
        { cwd: root },
        {
          name: 'Not A Slug',
          description: 'x',
          body: BODY,
          author: undefined,
          version: undefined,
          license: undefined,
          groups: [],
          dependencies: [],
        },
      ).pipe(Effect.flip);

      Vitest.expect(error).toContain('Invalid skill name');
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

Vitest.describe('Engines.list / load / modify / remove', () => {
  Vitest.it.effect('lists, shows, updates, and deletes a skill', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      yield* Engines.create(
        { cwd: root },
        {
          name: 'alpha',
          description: 'first',
          body: BODY,
          author: undefined,
          version: undefined,
          license: undefined,
          groups: [],
          dependencies: [],
        },
      );

      const listed = yield* Engines.list({ cwd: root });
      Vitest.expect(listed.map((skill) => skill.id)).toStrictEqual(['alpha']);
      Vitest.expect(Rows.listRows(listed).map((row) => row.name)).toStrictEqual(['alpha']);

      const raw = yield* Engines.load({ cwd: root }, 'alpha');
      Vitest.expect(raw).toContain('name: alpha');

      const updated = yield* Engines.modify(
        { cwd: root },
        {
          name: 'alpha',
          description: 'changed',
          body: undefined,
          author: undefined,
          version: '1.1.0',
          license: undefined,
          groups: undefined,
          dependencies: undefined,
        },
      );

      Vitest.expect(updated.description).toBe('changed');
      Vitest.expect(updated.version).toBe('1.1.0');
      Vitest.expect(updated.id).toBe('alpha');

      const modified = yield* Engines.list({ cwd: root });
      Vitest.expect(modified[0]?.description).toBe('changed');

      yield* Engines.remove({ cwd: root }, 'alpha');
      Vitest.expect(yield* Engines.list({ cwd: root })).toStrictEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('fails on an unknown skill', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      Vitest.expect(yield* Engines.load({ cwd: root }, 'missing').pipe(Effect.flip)).toBe(
        "Unknown skill 'missing'.",
      );
      Vitest.expect(yield* Engines.remove({ cwd: root }, 'missing').pipe(Effect.flip)).toBe(
        "Unknown skill 'missing'.",
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});

Vitest.describe('Engines.verify', () => {
  Vitest.it.effect('reports malformed montflow files as invalid when verifying every skill', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      yield* writeRaw(root, 'mf-broken', '# no frontmatter\n');

      const report = yield* Engines.verify({ cwd: root }, undefined);
      Vitest.expect(report.valid).toBe(false);
      Vitest.expect(report.entries.map((entry) => entry.name)).toStrictEqual(['mf-broken']);
      Vitest.expect(report.issueCount).toBeGreaterThan(0);
      Vitest.expect(Rows.verifyRows(report).map((row) => row.field)).toContain('frontmatter');
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('passes a generic skill that only exists, however malformed', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      yield* writeRaw(root, 'effect', '# upstream shape\n');

      const report = yield* Engines.verify({ cwd: root }, 'effect');
      Vitest.expect(report.valid).toBe(true);
      Vitest.expect(report.issueCount).toBe(0);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('exempts a diverged montflow skill and marks it diverged', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      yield* writeRaw(
        root,
        'mf-renegade',
        [
          '---',
          'name: mf-renegade',
          'description: Deliberately off-standard.',
          'metadata:',
          '  diverged: true',
          '---',
          '',
          '# When To Use',
          '',
          'x.',
          '',
        ].join('\n'),
      );

      const report = yield* Engines.verify({ cwd: root }, 'mf-renegade');
      Vitest.expect(report.valid).toBe(true);
      Vitest.expect(report.issueCount).toBe(0);
      Vitest.expect(report.entries[0]?.result.diverged).toBe(true);
      Vitest.expect(Rows.verifyRows(report)).toStrictEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('an explicit unknown name fails', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot;
      Vitest.expect(yield* Engines.verify({ cwd: root }, 'nope').pipe(Effect.flip)).toBe(
        "Unknown skill 'nope'.",
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
