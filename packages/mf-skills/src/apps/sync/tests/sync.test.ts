import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Schema } from 'effect';
import { type SkillsConfig, readLock, writeConfig } from '@montflow/cli';
import * as Sync from '../index.js';

/** One temp area: the checkout to read and the workspace to write. */
interface Sandbox {
  readonly root: string;
  readonly checkout: string;
  readonly workspace: string;
}

/** Joins path segments with the platform Path service. */
const join = (...segments: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;

    return path.join(...segments);
  });

/** Build a throwaway checkout + workspace pair, removed when the use scope closes. */
const withSandbox = <A, E>(
  use: (sandbox: Sandbox) => Effect.Effect<A, E, FileSystem.FileSystem | Path.Path>,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-skills-sync-' });
    const checkout = yield* join(root, 'checkout');
    const workspace = yield* join(root, 'workspace');
    yield* fs.makeDirectory(checkout, { recursive: true });
    yield* fs.makeDirectory(workspace, { recursive: true });

    return yield* use({ root, checkout, workspace });
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

/** Write one fixture file, creating its parent directories. */
const write = (root: string, relative: string, contents: string | Uint8Array) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(root, relative);
    yield* fs.makeDirectory(path.dirname(file), { recursive: true });

    yield* fs.writeFile(
      file,
      contents instanceof Uint8Array ? contents : new TextEncoder().encode(contents),
    );
  });

/** A sandbox root's `.agents/skills` store. */
const store = (root: string) => join(root, '.agents', 'skills');

/** A minimal SKILL.md body, with optional extra frontmatter lines. */
const skillFile = (name: string, extraFrontmatter = ''): string =>
  `---\nname: ${name}\ndescription: ${name} skill.\n${extraFrontmatter}---\n\n# When To Use\n\nBody.\n`;

/** Nested frontmatter that marks a skill internal. */
const INTERNAL = 'metadata:\n  internal: true\n';

/** Nested frontmatter that marks a target skill diverged (workspace-owned). */
const DIVERGED = 'metadata:\n  diverged: true\n';

/** Write a skill into a root's store, with optional extra files. */
const writeSkill = (
  root: string,
  name: string,
  options: {
    readonly internal?: boolean;
    readonly diverged?: boolean;
    readonly files?: Readonly<Record<string, string | Uint8Array>>;
  } = {},
) =>
  Effect.gen(function* () {
    const base = `.agents/skills/${name}`;
    const flag = options.internal === true ? INTERNAL : options.diverged === true ? DIVERGED : '';

    yield* write(root, `${base}/SKILL.md`, skillFile(name, flag));
    yield* Effect.forEach(
      Object.entries(options.files ?? {}),
      ([file, contents]) => write(root, `${base}/${file}`, contents),
      { discard: true },
    );
  });

/** One fixture file's text, or undefined when it is absent. */
const readAt = (root: string, relative: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs
      .readFileString(yield* join(root, relative))
      .pipe(Effect.orElseSucceed((): string | undefined => undefined));
  });

/** True when a path exists. */
const pathExists = (target: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.exists(target);
  });

/** This checkout, which the package-relative default source names. */
const repoRoot = Effect.gen(function* () {
  const path = yield* Path.Path;

  return path.resolve(import.meta.dirname, '..', '..', '..', '..', '..', '..');
});

/** Staged temps and rename backups a run should never leave behind. */
const leftoversIn = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const entries = yield* fs.readDirectory(dir);

    return entries.filter((entry) => entry.includes('.tmp') || entry.includes('.bak'));
  });

/** Frontmatter spellings that do or do not mean `metadata.internal: true`. */
const INTERNAL_CASES: ReadonlyArray<readonly [string, string, boolean]> = [
  ['block mapping', 'metadata:\n  internal: true\n', true],
  ['flow mapping', 'metadata: {internal: true}\n', true],
  ['flow mapping with spaces', 'metadata: { internal: true }\n', true],
  ['quoted and padded scalar', 'metadata:\n  internal: " true "\n', true],
  ['single-quoted scalar', "metadata:\n  internal: 'true'\n", true],
  ['uppercase scalar', 'metadata:\n  internal: TRUE\n', true],
  ['top-level internal key', 'internal: true\n', false],
  ['nested internal under another parent', 'review:\n  internal: true\n', false],
  ['deeper nested internal', 'metadata:\n  labels:\n    internal: true\n', false],
  ['explicit false', 'metadata:\n  internal: false\n', false],
  ['flow mapping false', 'metadata: {internal: false}\n', false],
];

Vitest.describe('Sync.isInternalSkill', () => {
  for (const [label, frontmatter, expected] of INTERNAL_CASES) {
    Vitest.it(`reads ${label} as ${expected ? 'internal' : 'public'}`, () => {
      Vitest.expect(Sync.isInternalSkill(skillFile('probe', frontmatter))).toBe(expected);
    });
  }

  Vitest.it('treats absent metadata and missing frontmatter as public', () => {
    Vitest.expect(Sync.isInternalSkill(skillFile('open'))).toBe(false);
    Vitest.expect(Sync.isInternalSkill('# no frontmatter here\n')).toBe(false);
  });

  Vitest.it('reads diverged as public, not internal', () => {
    Vitest.expect(Sync.isInternalSkill(skillFile('probe', 'metadata:\n  diverged: true\n'))).toBe(
      false,
    );
    Vitest.expect(Sync.isInternalSkill(skillFile('probe', 'diverged: true\n'))).toBe(false);
  });
});

Vitest.describe('Sync.resolveDefaultSource', () => {
  Vitest.it.effect('uses the package checkout when it is a checkout', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const packageCheckout = yield* join(sandbox.root, 'package');
        const cwdCheckout = yield* join(sandbox.root, 'cwd-checkout');
        yield* Effect.all(
          [
            fs.makeDirectory(yield* join(packageCheckout, '.agents', 'skills'), {
              recursive: true,
            }),
            fs.makeDirectory(yield* join(cwdCheckout, '.agents', 'skills'), { recursive: true }),
            write(cwdCheckout, 'packages/mf-skills/package.json', '{}\n'),
          ],
          { discard: true },
        );

        const resolved = yield* Sync.resolveDefaultSource({ packageCheckout, cwd: cwdCheckout });
        Vitest.expect(resolved).toBe(packageCheckout);
      }),
    ),
  );

  Vitest.it.effect('falls back to a montflow checkout at cwd', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const packageCheckout = yield* join(sandbox.root, 'package');
        const cwdCheckout = yield* join(sandbox.root, 'cwd-checkout');
        yield* Effect.all(
          [
            fs.makeDirectory(yield* join(packageCheckout, '.agents', 'skills'), {
              recursive: true,
            }),
            fs.makeDirectory(yield* join(cwdCheckout, '.agents', 'skills'), { recursive: true }),
            write(cwdCheckout, 'packages/mf-skills/package.json', '{}\n'),
          ],
          { discard: true },
        );
        // Simulate a compiled binary: the package-relative path is not a checkout.
        yield* fs.remove(yield* join(packageCheckout, '.agents'), { recursive: true });

        const resolved = yield* Sync.resolveDefaultSource({ packageCheckout, cwd: cwdCheckout });
        Vitest.expect(resolved).toBe(cwdCheckout);
      }),
    ),
  );

  Vitest.it.effect('refuses when neither candidate is a checkout', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const packageCheckout = yield* join(sandbox.root, 'package');
        const cwdStore = yield* join(sandbox.root, 'merely-a-workspace');
        yield* Effect.all(
          [
            fs.makeDirectory(packageCheckout, { recursive: true }),
            fs.makeDirectory(yield* join(cwdStore, '.agents', 'skills'), { recursive: true }),
          ],
          { discard: true },
        );

        const refusal = yield* Sync.resolveDefaultSource({
          packageCheckout,
          cwd: cwdStore,
        }).pipe(Effect.flip);

        Vitest.expect(refusal).toContain('--source <checkout>');
        Vitest.expect(refusal).toContain(packageCheckout);
        Vitest.expect(refusal).toContain(cwdStore);
      }),
    ),
  );
});

Vitest.describe('Sync.runSync', () => {
  Vitest.it.effect('leaves a skill a package ships to that CLI, reported as cli-owned', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* Effect.all(
          [
            writeSkill(sandbox.checkout, 'alpha'),
            writeSkill(sandbox.checkout, 'mf-tool-run'),
            write(
              sandbox.checkout,
              'packages/mf-tool/artifacts.json',
              Schema.encodeSync(Schema.fromJsonString(Schema.Json))({
                schema: 2,
                package: '@montflow/tool',
                artifacts: [
                  {
                    kind: 'skill',
                    name: 'mf-tool-run',
                    source: 'skills/mf-tool-run',
                    target: '.agents/skills/mf-tool-run',
                  },
                ],
                retired: [],
              }),
            ),
          ],
          { discard: true },
        );
        const result = yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });
        Vitest.expect(
          result.skills.map((skill) => [skill.name, skill.outcome, skill.reason]),
        ).toStrictEqual([
          ['alpha', 'added', undefined],
          ['mf-tool-run', 'skipped', 'cli-owned'],
        ]);
        Vitest.expect(
          yield* readAt(sandbox.workspace, '.agents/skills/mf-tool-run/SKILL.md'),
        ).toBeUndefined();
      }),
    ),
  );

  Vitest.it.effect(
    'copies public skills, reports internal ones as skipped, and ignores non-skills',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          yield* Effect.all(
            [
              writeSkill(sandbox.checkout, 'alpha', { files: { 'CHANGELOG.md': '# changelog\n' } }),
              writeSkill(sandbox.checkout, 'secret', { internal: true }),
              write(sandbox.checkout, '.agents/skills/notes/README.md', 'not a skill\n'),
            ],
            { discard: true },
          );
          const result = yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });

          Vitest.expect(result.source).toBe(yield* store(sandbox.checkout));
          Vitest.expect(result.target).toBe(yield* store(sandbox.workspace));
          Vitest.expect(result.sourceRoot).toBe(sandbox.checkout);
          Vitest.expect(result.targetRoot).toBe(sandbox.workspace);
          Vitest.expect(result.check).toBe(false);
          Vitest.expect(result.skills.map((skill) => [skill.name, skill.outcome])).toStrictEqual([
            ['alpha', 'added'],
            ['secret', 'skipped'],
          ]);
          Vitest.expect(result.skills.find((skill) => skill.name === 'secret')?.reason).toBe(
            'internal',
          );
          Vitest.expect(result.changed).toStrictEqual(['alpha']);
          Vitest.expect(result.drifted).toBe(true);
          Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md')).toBe(
            skillFile('alpha'),
          );
          Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/CHANGELOG.md')).toBe(
            '# changelog\n',
          );
          Vitest.expect(
            yield* readAt(sandbox.workspace, '.agents/skills/secret/SKILL.md'),
          ).toBeUndefined();
        }),
      ),
  );

  Vitest.it.effect('is idempotent and reports each skill unchanged on a second run', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* writeSkill(sandbox.checkout, 'alpha');
        yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });
        const second = yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });

        Vitest.expect(second.skills.map((skill) => skill.outcome)).toStrictEqual(['unchanged']);
        Vitest.expect(second.skills[0]?.files).toStrictEqual([
          { file: 'SKILL.md', outcome: 'unchanged' },
        ]);
        Vitest.expect(second.drifted).toBe(false);
      }),
    ),
  );

  Vitest.it.effect('leaves a diverged target skill alone and reports it skipped', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* Effect.all(
          [writeSkill(sandbox.checkout, 'alpha'), writeSkill(sandbox.checkout, 'beta')],
          { discard: true },
        );
        // First sync copies both; then the workspace diverges `beta` and edits it.
        yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });
        yield* write(
          sandbox.workspace,
          '.agents/skills/beta/SKILL.md',
          skillFile('beta', 'metadata:\n  diverged: true\n') + '\nlocal edit\n',
        );

        const checked = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
          check: true,
        });

        Vitest.expect(
          checked.skills.map((skill) => [skill.name, skill.outcome, skill.reason]),
        ).toStrictEqual([
          ['alpha', 'unchanged', undefined],
          ['beta', 'skipped', 'diverged'],
        ]);
        Vitest.expect(checked.drifted).toBe(false);

        // A real sync also leaves the diverged target bytes alone.
        const synced = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
        });

        Vitest.expect(synced.skills.find((skill) => skill.name === 'beta')?.outcome).toBe(
          'skipped',
        );
        Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/beta/SKILL.md')).toBe(
          skillFile('beta', 'metadata:\n  diverged: true\n') + '\nlocal edit\n',
        );
      }),
    ),
  );

  Vitest.it.effect('reports drift for a non-diverged edited target and overwrites it', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* writeSkill(sandbox.checkout, 'alpha');
        yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });
        yield* write(
          sandbox.workspace,
          '.agents/skills/alpha/SKILL.md',
          skillFile('alpha') + '\nedit\n',
        );

        const checked = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
          check: true,
        });

        Vitest.expect(checked.skills[0]?.outcome).toBe('updated');
        Vitest.expect(checked.drifted).toBe(true);

        yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
        });
        Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md')).toBe(
          skillFile('alpha'),
        );
      }),
    ),
  );

  Vitest.it.effect('overwrites only the files whose bytes differ', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* writeSkill(sandbox.checkout, 'alpha', {
          files: { 'CHANGELOG.md': '# one\n', 'GATES.md': '# gates\n' },
        });
        yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });
        yield* Effect.all(
          [
            write(
              sandbox.checkout,
              '.agents/skills/alpha/SKILL.md',
              skillFile('alpha', 'version: 2.0.0\n'),
            ),
            write(sandbox.checkout, '.agents/skills/alpha/CHANGELOG.md', '# two\n'),
          ],
          { discard: true },
        );
        const updated = yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });

        Vitest.expect(updated.skills[0]?.outcome).toBe('updated');
        Vitest.expect(updated.skills[0]?.files).toStrictEqual([
          { file: 'CHANGELOG.md', outcome: 'updated' },
          { file: 'GATES.md', outcome: 'unchanged' },
          { file: 'SKILL.md', outcome: 'updated' },
        ]);
        Vitest.expect(updated.changed).toStrictEqual(['alpha']);
        Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/CHANGELOG.md')).toBe(
          '# two\n',
        );
        Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/GATES.md')).toBe(
          '# gates\n',
        );
      }),
    ),
  );

  Vitest.it.effect('runs report-only: computes drift and writes nothing', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* writeSkill(sandbox.checkout, 'alpha');

        const checked = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
          check: true,
        });

        Vitest.expect(checked.check).toBe(true);
        Vitest.expect(checked.skills.map((skill) => skill.outcome)).toStrictEqual(['added']);
        Vitest.expect(checked.drifted).toBe(true);
        Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md')).toBe(
          undefined,
        );
        Vitest.expect(yield* pathExists(yield* join(sandbox.workspace, '.agents'))).toBe(false);
      }),
    ),
  );

  Vitest.it.effect('reports no drift once the target matches the source', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* writeSkill(sandbox.checkout, 'alpha', { files: { 'GATES.md': '# g\n' } });
        yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });

        const checked = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
          check: true,
        });

        Vitest.expect(checked.drifted).toBe(false);
        Vitest.expect(checked.skills.map((skill) => skill.outcome)).toStrictEqual(['unchanged']);
      }),
    ),
  );

  Vitest.it.effect('leaves extra target skills and extra target files untouched', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* Effect.all(
          [
            writeSkill(sandbox.checkout, 'alpha', { files: { 'CHANGELOG.md': '# new\n' } }),
            writeSkill(sandbox.workspace, 'legacy'),
            write(sandbox.workspace, '.agents/skills/alpha/local.md', 'keep me\n'),
          ],
          { discard: true },
        );
        yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });

        Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/legacy/SKILL.md')).toBe(
          skillFile('legacy'),
        );
        Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/local.md')).toBe(
          'keep me\n',
        );
        Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/CHANGELOG.md')).toBe(
          '# new\n',
        );
      }),
    ),
  );

  Vitest.it.effect('copies nested files and binary bytes verbatim', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const bytes = Uint8Array.from([0, 255, 1, 2, 0, 10, 13]);
        yield* writeSkill(sandbox.checkout, 'assets', {
          files: { 'docs/guide.md': '# guide\n', 'media/logo.bin': bytes },
        });
        const result = yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });

        Vitest.expect(result.skills[0]?.files.map((file) => file.file)).toStrictEqual([
          'SKILL.md',
          'docs/guide.md',
          'media/logo.bin',
        ]);
        Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/assets/docs/guide.md')).toBe(
          '# guide\n',
        );

        const copied = yield* fs.readFile(
          yield* join(sandbox.workspace, '.agents/skills/assets/media/logo.bin'),
        );

        Vitest.expect(new Uint8Array(copied)).toStrictEqual(bytes);
      }),
    ),
  );

  Vitest.it.effect('does not list or copy a symlinked skill directory in the source', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* writeSkill(sandbox.checkout, 'real');
        yield* fs.symlink(
          yield* join(yield* store(sandbox.checkout), 'real'),
          yield* join(yield* store(sandbox.checkout), 'alias'),
        );

        const result = yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });

        Vitest.expect(result.skills.map((skill) => skill.name)).toStrictEqual(['real']);
        Vitest.expect(
          yield* pathExists(yield* join(yield* store(sandbox.workspace), 'alias')),
        ).toBe(false);
      }),
    ),
  );

  Vitest.it.effect('resolves the package checkout when --source is omitted', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const result = yield* Sync.runSync({
          dir: sandbox.workspace,
          check: true,
        });

        Vitest.expect(result.source).toBe(yield* store(yield* repoRoot));
        Vitest.expect(result.skills.length).toBeGreaterThan(0);
      }),
    ),
  );

  Vitest.it.effect('treats an empty --source and an empty --target as absent', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fromEmpty = yield* Sync.runSync({
          from: '',
          dir: sandbox.workspace,
          cwd: sandbox.checkout,
          check: true,
        });

        const fromOmitted = yield* Sync.runSync({
          dir: sandbox.workspace,
          cwd: sandbox.checkout,
          check: true,
        });

        Vitest.expect(fromEmpty.source).toBe(fromOmitted.source);
        Vitest.expect(fromEmpty.source).toBe(yield* store(yield* repoRoot));

        yield* writeSkill(sandbox.checkout, 'alpha');

        const dirEmpty = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: '',
          cwd: sandbox.workspace,
        });

        Vitest.expect(dirEmpty.target).toBe(yield* store(sandbox.workspace));
        Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md')).toBe(
          skillFile('alpha'),
        );
      }),
    ),
  );

  Vitest.it.effect('refuses a target skill symlinked outside the store', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const outside = yield* join(sandbox.root, 'outside');
        yield* Effect.all(
          [
            writeSkill(sandbox.checkout, 'alpha'),
            write(outside, 'SKILL.md', 'LOCAL MINE\n'),
            fs.makeDirectory(yield* store(sandbox.workspace), { recursive: true }),
          ],
          { discard: true },
        );
        yield* fs.symlink(outside, yield* join(yield* store(sandbox.workspace), 'alpha'));

        const refusal = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
        }).pipe(Effect.flip);

        Vitest.expect(refusal).toContain('refusing to write');
        Vitest.expect(refusal).toContain(yield* join(yield* store(sandbox.workspace), 'alpha'));
        Vitest.expect(refusal).toContain(yield* store(sandbox.workspace));
        Vitest.expect(yield* readAt(outside, 'SKILL.md')).toBe('LOCAL MINE\n');
      }),
    ),
  );

  Vitest.it.effect('refuses a target file symlinked outside the store', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const outside = yield* join(sandbox.root, 'outside.md');
        const linked = yield* join(yield* store(sandbox.workspace), 'alpha', 'SKILL.md');
        yield* Effect.all(
          [
            writeSkill(sandbox.checkout, 'alpha'),
            writeSkill(sandbox.workspace, 'alpha'),
            write(sandbox.root, 'outside.md', 'LOCAL MINE\n'),
          ],
          { discard: true },
        );
        yield* fs.remove(linked, { force: true });
        yield* fs.symlink(outside, linked);

        const refusal = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
        }).pipe(Effect.flip);

        Vitest.expect(refusal).toContain('refusing to write');
        Vitest.expect(refusal).toContain(linked);
        Vitest.expect(yield* readAt(sandbox.root, 'outside.md')).toBe('LOCAL MINE\n');
      }),
    ),
  );

  Vitest.it.effect('allows a symlinked store, using its real path as the root', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const realStore = yield* join(sandbox.root, 'real-store');
        yield* Effect.all(
          [
            writeSkill(sandbox.checkout, 'alpha'),
            fs.makeDirectory(realStore, { recursive: true }),
            fs.makeDirectory(yield* join(sandbox.workspace, '.agents'), { recursive: true }),
          ],
          { discard: true },
        );
        yield* fs.symlink(realStore, yield* store(sandbox.workspace));

        const result = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
        });

        Vitest.expect(result.skills[0]?.outcome).toBe('added');
        Vitest.expect(yield* readAt(realStore, 'alpha/SKILL.md')).toBe(skillFile('alpha'));
      }),
    ),
  );

  Vitest.it.effect('refuses a source store with no skill directories', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* fs.makeDirectory(yield* store(sandbox.checkout), { recursive: true });

        const empty = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
        }).pipe(Effect.flip);

        Vitest.expect(empty).toContain('no skill directories');
        Vitest.expect(empty).toContain(yield* store(sandbox.checkout));
        Vitest.expect(empty).toContain('--source <checkout>');

        yield* write(sandbox.checkout, '.agents/skills/README.md', 'not a skill\n');

        const filesOnly = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
        }).pipe(Effect.flip);

        Vitest.expect(filesOnly).toContain('no skill directories');
      }),
    ),
  );

  Vitest.it.effect('refuses a source store holding only directories that are not skills', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        // A directory without a SKILL.md is not a skill, so a store full of
        // notes still has nothing to verify and must not report `current`.
        yield* write(sandbox.checkout, '.agents/skills/notes/README.md', '# notes\n');

        for (const check of [false, true]) {
          const refusal = yield* Sync.runSync({
            from: sandbox.checkout,
            dir: sandbox.workspace,
            check,
          }).pipe(Effect.flip);

          Vitest.expect(refusal).toContain('no skill directories');
          Vitest.expect(refusal).toContain(yield* store(sandbox.checkout));
          Vitest.expect(refusal).toContain('--source <checkout>');
        }

        Vitest.expect(yield* pathExists(yield* join(sandbox.workspace, '.agents'))).toBe(false);
      }),
    ),
  );

  Vitest.it.effect('accepts a source store whose only skills are internal', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        // Skipped entries are outcomes, not an empty store: internal-only is a
        // real store that installs nothing.
        yield* writeSkill(sandbox.checkout, 'secret', { internal: true });
        const result = yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });

        Vitest.expect(result.skills.map((skill) => [skill.name, skill.outcome])).toStrictEqual([
          ['secret', 'skipped'],
        ]);
        Vitest.expect(result.changed).toStrictEqual([]);
        Vitest.expect(result.drifted).toBe(false);
        Vitest.expect(
          yield* pathExists(yield* join(yield* store(sandbox.workspace), 'secret')),
        ).toBe(false);
      }),
    ),
  );

  Vitest.it.effect('writes through sibling temps and leaves none behind', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* writeSkill(sandbox.checkout, 'alpha', { files: { 'CHANGELOG.md': '# one\n' } });
        yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });

        Vitest.expect(
          yield* leftoversIn(yield* join(yield* store(sandbox.workspace), 'alpha')),
        ).toStrictEqual([]);
        Vitest.expect(
          yield* fs.readDirectory(yield* join(yield* store(sandbox.workspace), 'alpha')),
        ).toStrictEqual(['CHANGELOG.md', 'SKILL.md']);
        Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md')).toBe(
          skillFile('alpha'),
        );
      }),
    ),
  );

  Vitest.it.effect('fails cleanly when the target directory is read-only', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;

        // Root ignores directory permissions, so the check would be vacuous.
        if (process.getuid?.() === 0) return;
        yield* writeSkill(sandbox.checkout, 'alpha', { files: { 'CHANGELOG.md': '# one\n' } });
        yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });

        const target = yield* join(yield* store(sandbox.workspace), 'alpha');
        yield* write(sandbox.checkout, '.agents/skills/alpha/CHANGELOG.md', '# two\n');
        yield* fs.chmod(target, 0o555);

        const refusal = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
        }).pipe(Effect.flip, Effect.ensuring(fs.chmod(target, 0o755).pipe(Effect.orDie)));

        Vitest.expect(refusal).toContain('cannot write');
        Vitest.expect(yield* leftoversIn(target)).toStrictEqual([]);
        Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md')).toBe(
          skillFile('alpha'),
        );
      }),
    ),
  );

  Vitest.it.effect(
    'refuses a nested directory symlinked outside the store when the destination is absent',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          // `alpha/docs` exists and is a link; `alpha/docs/guide.md` does not
          // exist anywhere. Resolving only the leaf would miss the link.
          const outside = yield* join(sandbox.root, 'outside');
          const linked = yield* join(yield* store(sandbox.workspace), 'alpha', 'docs');
          yield* Effect.all(
            [
              writeSkill(sandbox.checkout, 'alpha', { files: { 'docs/guide.md': '# guide\n' } }),
              writeSkill(sandbox.workspace, 'alpha'),
              fs.makeDirectory(outside, { recursive: true }),
            ],
            { discard: true },
          );
          yield* fs.symlink(outside, linked);

          const refusal = yield* Sync.runSync({
            from: sandbox.checkout,
            dir: sandbox.workspace,
          }).pipe(Effect.flip);

          Vitest.expect(refusal).toContain('refusing to write');
          Vitest.expect(refusal).toContain(
            yield* join(yield* store(sandbox.workspace), 'alpha', 'docs', 'guide.md'),
          );
          Vitest.expect(refusal).toContain(yield* store(sandbox.workspace));
          Vitest.expect(yield* fs.readDirectory(outside)).toStrictEqual([]);
          Vitest.expect(
            yield* pathExists(
              yield* join(yield* store(sandbox.workspace), 'alpha', 'docs', 'guide.md'),
            ),
          ).toBe(false);
          Vitest.expect(
            yield* leftoversIn(yield* join(yield* store(sandbox.workspace), 'alpha')),
          ).toStrictEqual([]);
        }),
      ),
  );

  Vitest.it.effect(
    'stages every changed file before renaming, so a failed stage leaves the skill untouched',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;

          // Root ignores directory permissions, so the check would be vacuous.
          if (process.getuid?.() === 0) return;
          yield* writeSkill(sandbox.checkout, 'alpha', { files: { 'docs/guide.md': '# v1\n' } });
          yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });
          yield* Effect.all(
            [
              write(
                sandbox.checkout,
                '.agents/skills/alpha/SKILL.md',
                skillFile('alpha', 'version: 2.0.0\n'),
              ),
              write(sandbox.checkout, '.agents/skills/alpha/docs/guide.md', '# v2\n'),
            ],
            { discard: true },
          );
          const target = yield* join(yield* store(sandbox.workspace), 'alpha');
          const docs = yield* join(target, 'docs');
          yield* fs.chmod(docs, 0o555);

          const refusal = yield* Sync.runSync({
            from: sandbox.checkout,
            dir: sandbox.workspace,
          }).pipe(Effect.flip, Effect.ensuring(fs.chmod(docs, 0o755).pipe(Effect.orDie)));

          Vitest.expect(refusal).toContain('cannot write');
          // SKILL.md stages first; the docs failure must discard it rather
          // than leave the skill half-updated.
          Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md')).toBe(
            skillFile('alpha'),
          );
          Vitest.expect(
            yield* readAt(sandbox.workspace, '.agents/skills/alpha/docs/guide.md'),
          ).toBe('# v1\n');
          Vitest.expect(yield* leftoversIn(target)).toStrictEqual([]);
          Vitest.expect(yield* leftoversIn(docs)).toStrictEqual([]);
        }),
      ),
  );

  Vitest.it.effect('names the skills already applied when a later skill fails', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;

        // Root ignores directory permissions, so the check would be vacuous.
        if (process.getuid?.() === 0) return;
        yield* Effect.all(
          [
            writeSkill(sandbox.checkout, 'alpha'),
            writeSkill(sandbox.checkout, 'beta'),
            writeSkill(sandbox.checkout, 'gamma', { files: { 'CHANGELOG.md': '# two\n' } }),
            write(sandbox.workspace, '.agents/skills/gamma/SKILL.md', skillFile('gamma')),
            write(sandbox.workspace, '.agents/skills/gamma/CHANGELOG.md', '# one\n'),
          ],
          { discard: true },
        );
        const target = yield* join(yield* store(sandbox.workspace), 'gamma');
        yield* fs.chmod(target, 0o555);

        const refusal = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
        }).pipe(Effect.flip, Effect.ensuring(fs.chmod(target, 0o755).pipe(Effect.orDie)));

        Vitest.expect(refusal).toContain('cannot write');
        Vitest.expect(refusal).toContain('already applied: alpha (added), beta (added)');
        Vitest.expect(refusal).toContain('failed: gamma');
        // The failing skill is untouched even though earlier skills landed.
        Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/gamma/CHANGELOG.md')).toBe(
          '# one\n',
        );
        Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md')).toBe(
          skillFile('alpha'),
        );
      }),
    ),
  );

  Vitest.it.effect('rolls back the files already renamed when a later rename fails', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* writeSkill(sandbox.checkout, 'alpha', {
          files: { 'CHANGELOG.md': '# one\n', 'docs/guide.md': '# v1\n' },
        });
        yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });
        yield* Effect.all(
          [
            write(
              sandbox.checkout,
              '.agents/skills/alpha/SKILL.md',
              skillFile('alpha', 'version: 2.0.0\n'),
            ),
            write(sandbox.checkout, '.agents/skills/alpha/CHANGELOG.md', '# two\n'),
            write(sandbox.checkout, '.agents/skills/alpha/docs/guide.md', '# v2\n'),
          ],
          { discard: true },
        );
        // A pre-existing directory at a destination makes the last rename
        // fail after `SKILL.md` and `CHANGELOG.md` have already been renamed
        // into place.
        const target = yield* join(yield* store(sandbox.workspace), 'alpha');
        const guide = yield* join(target, 'docs', 'guide.md');
        yield* fs.remove(guide);
        yield* fs.makeDirectory(guide, { recursive: true });

        const refusal = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
        }).pipe(Effect.flip);

        Vitest.expect(refusal).toContain('cannot write');
        Vitest.expect(refusal).toContain('failed: alpha');
        // Backups are copies, so the destinations that existed before the run
        // are never missing: after rollback every one of them is present with
        // its old bytes. The early renames must be undone, not left at the new
        // bytes.
        const skill = yield* join(target, 'SKILL.md');
        Vitest.expect(yield* pathExists(skill)).toBe(true);
        Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md')).toBe(
          skillFile('alpha'),
        );
        Vitest.expect(yield* pathExists(yield* join(target, 'CHANGELOG.md'))).toBe(true);
        Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/CHANGELOG.md')).toBe(
          '# one\n',
        );
        Vitest.expect(
          yield* readAt(sandbox.workspace, '.agents/skills/alpha/docs/guide.md'),
        ).toBeUndefined();
        Vitest.expect((yield* fs.stat(guide)).type).toBe('Directory');
        Vitest.expect(yield* leftoversIn(target)).toStrictEqual([]);
        Vitest.expect(yield* leftoversIn(yield* join(target, 'docs'))).toStrictEqual([]);
      }),
    ),
  );

  Vitest.it.effect('removes every directory it created when staging fails', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        // A name at the filesystem's limit leaves no room for the staged
        // sibling's suffix, so the second file fails after both directories
        // (`alpha` and `alpha/docs`) have been created.
        const long = `${'x'.repeat(246)}.md`;
        yield* writeSkill(sandbox.checkout, 'alpha', { files: { [`docs/${long}`]: '# long\n' } });

        const refusal = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
        }).pipe(Effect.flip);

        Vitest.expect(refusal).toContain('cannot write');
        Vitest.expect(
          yield* pathExists(yield* join(yield* store(sandbox.workspace), 'alpha')),
        ).toBe(false);
        // Cleanup runs child-first, so the whole store it created is gone.
        Vitest.expect(yield* pathExists(yield* join(sandbox.workspace, '.agents'))).toBe(false);
      }),
    ),
  );

  Vitest.it.effect('refuses a missing source store and names a typeable fix', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const absent = yield* join(sandbox.checkout, 'absent');

        const refusal = yield* Sync.runSync({ from: absent, dir: sandbox.workspace }).pipe(
          Effect.flip,
        );

        Vitest.expect(refusal).toContain('no skills store');
        Vitest.expect(refusal).toContain('/mf-skills sync --source <checkout>');

        const binaryRefusal = yield* Sync.runSync({
          from: absent,
          dir: sandbox.workspace,
          invocation: 'mf skills sync',
        }).pipe(Effect.flip);

        Vitest.expect(binaryRefusal).toContain('mf skills sync --source <checkout>');
        Vitest.expect(binaryRefusal).not.toContain('/mf-skills sync');
      }),
    ),
  );
});

/** A skill whose frontmatter declares `groups:`. */
const groupedSkill = (root: string, name: string, groups: ReadonlyArray<string>) =>
  write(
    root,
    `.agents/skills/${name}/SKILL.md`,
    skillFile(name, `groups:\n${groups.map((group) => `  - ${group}\n`).join('')}`),
  );

/** A workspace `config.json` holding only the `skills` key. */
const skillsConfig = (root: string, skills: SkillsConfig) => writeConfig(root, { skills });

/** A checkout package that ships `name` through its own doctor. */
const domainSkill = (checkout: string, name: string) =>
  Effect.all(
    [
      writeSkill(checkout, name),
      write(
        checkout,
        'packages/mf-mode/artifacts.json',
        Schema.encodeSync(Schema.fromJsonString(Schema.Json))({
          schema: 2,
          package: '@montflow/mode',
          artifacts: [
            { kind: 'skill', name, source: `skills/${name}`, target: `.agents/skills/${name}` },
          ],
          retired: [],
        }),
      ),
    ],
    { discard: true },
  );

Vitest.describe('Sync.runSync with config.json skills', () => {
  Vitest.it.effect('installs no skill whose groups include an excluded group', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* groupedSkill(sandbox.checkout, 'effect-patterns', ['effect', 'typescript']);
        yield* groupedSkill(sandbox.checkout, 'git-commits', ['git']);
        yield* skillsConfig(sandbox.workspace, { exclude: ['group:effect'] });

        const result = yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });

        Vitest.expect(
          result.skills.map((skill) => [skill.name, skill.outcome, skill.reason]),
        ).toStrictEqual([
          ['effect-patterns', 'skipped', 'excluded'],
          ['git-commits', 'added', undefined],
        ]);
        Vitest.expect(
          yield* readAt(sandbox.workspace, '.agents/skills/effect-patterns/SKILL.md'),
        ).toBeUndefined();
        Vitest.expect(result.warnings).toStrictEqual([]);
      }),
    ),
  );

  Vitest.it.effect('records each synced skill in the lock as owned by montflow', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* writeSkill(sandbox.checkout, 'alpha');
        yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace, check: true });
        Vitest.expect(yield* readLock(sandbox.workspace)).toBeUndefined();

        yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });
        const lock = yield* readLock(sandbox.workspace);

        Vitest.expect(lock?.artifacts['.agents/skills/alpha']).toMatchObject({
          kind: 'skill',
          package: 'montflow',
          hash: Vitest.expect.stringMatching(/^sha256-[0-9a-f]{64}$/),
        });
      }),
    ),
  );

  Vitest.it.effect('skips ejected skills and excludes a skill both lists name', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* writeSkill(sandbox.checkout, 'alpha');
        yield* writeSkill(sandbox.checkout, 'beta');
        yield* writeSkill(sandbox.checkout, 'gamma');
        yield* write(sandbox.workspace, '.agents/skills/alpha/SKILL.md', 'ours\n');
        yield* skillsConfig(sandbox.workspace, {
          include: ['alpha', 'beta'],
          exclude: ['beta'],
          eject: ['alpha'],
        });

        const result = yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });

        Vitest.expect(result.skills.map((skill) => [skill.name, skill.reason])).toStrictEqual([
          ['alpha', 'ejected'],
          ['beta', 'excluded'],
          ['gamma', 'not-included'],
        ]);
        Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md')).toBe(
          'ours\n',
        );
      }),
    ),
  );

  Vitest.it.effect('never installs a domain skill an include names, and warns about it', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* domainSkill(sandbox.checkout, 'mf-mode');
        yield* writeSkill(sandbox.checkout, 'alpha');
        yield* skillsConfig(sandbox.workspace, { include: ['mf-mode', 'alpha', 'ghost-*'] });

        const result = yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });

        Vitest.expect(
          result.skills.map((skill) => [skill.name, skill.outcome, skill.reason]),
        ).toStrictEqual([
          ['alpha', 'added', undefined],
          ['mf-mode', 'skipped', 'cli-owned'],
        ]);
        Vitest.expect(
          yield* readAt(sandbox.workspace, '.agents/skills/mf-mode/SKILL.md'),
        ).toBeUndefined();
        Vitest.expect(result.warnings).toStrictEqual([
          'skills.include selector "mf-mode" matches no standalone skill',
          'skills.include selector "ghost-*" matches no standalone skill',
        ]);
      }),
    ),
  );

  Vitest.it.effect('refuses a config.json that does not decode', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* writeSkill(sandbox.checkout, 'alpha');
        yield* write(sandbox.workspace, '.agents/@montflow/config.json', '{"skilz":{}}\n');

        const refusal = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
        }).pipe(Effect.flip);

        Vitest.expect(refusal).toContain('.agents/@montflow/config.json');
        Vitest.expect(
          yield* readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md'),
        ).toBeUndefined();
      }),
    ),
  );
});
