import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import * as SkillStore from '../../../modules/skill-store/index.js';
import * as Sync from '../../sync/index.js';
import * as Renderers from '../renderers.apps.module.js';
import * as Slash from '../slash.apps.module.js';

/**
 * `sync` at the CLI boundary: the report each outcome renders, what a run
 * touches on disk, and the two front ends agreeing byte for byte.
 *
 * The engine's own behaviour lives in `../../sync/tests/sync.test.ts`; these
 * tests exist because two front ends can drift from one engine without either
 * unit test noticing — an exit code here, a missing line there.
 */

/** Platform services a sandboxed test may use: the store plus child processes. */
type Platform = SkillStore.StoreServices | ChildProcessSpawner.ChildProcessSpawner;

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

/** A sandbox root's `.agents/skills` store. */
const store = (root: string) => join(root, '.agents', 'skills');

/** Build a throwaway checkout + workspace pair, removed when the use scope closes. */
const withSandbox = <A, E>(use: (sandbox: Sandbox) => Effect.Effect<A, E, Platform>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-skills-cli-sync-' });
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

/** A minimal SKILL.md, with optional extra frontmatter lines. */
const skillFile = (name: string, extraFrontmatter = ''): string =>
  `---\nname: ${name}\ndescription: ${name} skill.\n${extraFrontmatter}---\n\n# When To Use\n\nBody.\n`;

/** Nested frontmatter that marks a skill internal. */
const INTERNAL = 'metadata:\n  internal: true\n';

/** Write a skill into a root's store, with optional extra files. */
const writeSkill = (
  root: string,
  name: string,
  options: {
    readonly internal?: boolean;
    readonly files?: Readonly<Record<string, string | Uint8Array>>;
  } = {},
) =>
  Effect.gen(function* () {
    const base = `.agents/skills/${name}`;

    yield* write(
      root,
      `${base}/SKILL.md`,
      skillFile(name, options.internal === true ? INTERNAL : ''),
    );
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

/** Every entry under a directory: base64 bytes per file, `<dir>` per directory. */
const contentsUnder = (root: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const entries = (yield* fs.readDirectory(root, { recursive: true })).toSorted();

    const pairs = yield* Effect.forEach(entries, (entry) =>
      fs.readFile(path.join(root, entry)).pipe(
        Effect.map((bytes) => Buffer.from(bytes).toString('base64')),
        Effect.orElseSucceed(() => '<dir>'),
        Effect.map((value) => [entry, value] as const),
      ),
    );

    return Object.fromEntries(pairs);
  });

/** Capture what a slash command notifies, in order. */
const recorder = () => {
  const messages: string[] = [];

  const ui: Slash.CliUi = {
    notify: (message) => {
      messages.push(message);
    },
  };

  return { ui, messages };
};

/** One binary invocation's exit status and output. */
interface Spawned {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Run `src/apps/cli/main.ts` the way a user does: the real binary, real argv. */
/** Run `apps/cli/src/main.ts skills ...` the way a user does: the real binary, real argv. */
const runBinary = (args: ReadonlyArray<string>, cwd?: string) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    // This package's root: the working directory `bun run --cwd packages/mf-skills` uses.
    const packageRoot = path.resolve(import.meta.dirname, '..', '..', '..', '..');
    const main = path.resolve(packageRoot, '../../apps/cli/src/main.ts');

    const handle = yield* spawner.spawn(
      ChildProcess.make('bun', ['run', main, 'skills', ...args], {
        cwd: cwd ?? packageRoot,
        env: { MONTFLOW_NO_UPDATE_CHECK: '1' },
        extendEnv: true,
      }),
    );

    const [stdout, stderr, status] = yield* Effect.all(
      [
        handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
        handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
        handle.exitCode,
      ],
      { concurrency: 'unbounded' },
    );

    return { status, stdout, stderr } satisfies Spawned;
  }).pipe(Effect.scoped);

Vitest.describe('Renderers.sync', () => {
  Vitest.it.effect('groups skills by outcome, in order, and omits empty groups', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* Effect.all(
          [
            writeSkill(sandbox.checkout, 'alpha'),
            writeSkill(sandbox.checkout, 'beta'),
            writeSkill(sandbox.checkout, 'gamma'),
            writeSkill(sandbox.checkout, 'secret', { internal: true }),
            write(
              sandbox.workspace,
              '.agents/skills/beta/SKILL.md',
              skillFile('beta', 'version: 0\n'),
            ),
            writeSkill(sandbox.workspace, 'gamma'),
          ],
          { discard: true },
        );

        const result = yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });
        Vitest.expect(result.skills.map((skill) => [skill.name, skill.outcome])).toStrictEqual([
          ['alpha', 'added'],
          ['beta', 'updated'],
          ['gamma', 'unchanged'],
          ['secret', 'skipped'],
        ]);

        Vitest.expect(Renderers.sync(result)).toBe(
          [
            `Synced ${sandbox.checkout} → ${sandbox.workspace}`,
            'Created (1)',
            '  alpha',
            'Updated (1)',
            '  beta',
            'Unchanged (1)',
            '  gamma',
            'Skipped (1)',
            '  secret — internal',
            '',
            '1 created · 1 updated · 1 unchanged · 1 skipped',
          ].join('\n'),
        );
      }),
    ),
  );

  Vitest.it.effect('adds a file line per source file only under verbose', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* Effect.all(
          [
            writeSkill(sandbox.checkout, 'alpha', {
              files: { 'CHANGELOG.md': '# new\n' },
            }),
            writeSkill(sandbox.checkout, 'secret', { internal: true }),
            write(sandbox.workspace, '.agents/skills/alpha/SKILL.md', skillFile('alpha')),
            write(sandbox.workspace, '.agents/skills/alpha/CHANGELOG.md', '# old\n'),
          ],
          { discard: true },
        );

        const result = yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });
        Vitest.expect(result.skills.map((skill) => skill.name)).toStrictEqual(['alpha', 'secret']);

        Vitest.expect(Renderers.sync(result).split('\n')).toStrictEqual([
          `Synced ${sandbox.checkout} → ${sandbox.workspace}`,
          'Updated (1)',
          '  alpha',
          'Skipped (1)',
          '  secret — internal',
          '',
          '1 updated · 1 skipped',
        ]);
        Vitest.expect(Renderers.sync(result, { verbose: true })).toBe(
          [
            `Synced ${sandbox.checkout} → ${sandbox.workspace}`,
            'Updated (1)',
            '  alpha',
            '    CHANGELOG.md: updated',
            '    SKILL.md: unchanged',
            'Skipped (1)',
            '  secret — internal',
            '',
            '1 updated · 1 skipped',
          ].join('\n'),
        );
      }),
    ),
  );
  Vitest.it.effect('renders a check verdict for current and drifted stores', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* Effect.all(
          [writeSkill(sandbox.checkout, 'alpha'), writeSkill(sandbox.checkout, 'beta')],
          {
            discard: true,
          },
        );
        yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });

        const current = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
          check: true,
        });

        Vitest.expect(Renderers.sync(current)).toBe(
          [
            `Checked ${sandbox.checkout} → ${sandbox.workspace}`,
            'Unchanged (2)',
            '  alpha',
            '  beta',
            '',
            '2 unchanged',
            '✓ current.',
          ].join('\n'),
        );

        yield* write(sandbox.workspace, '.agents/skills/alpha/SKILL.md', 'tampered\n');

        const drift = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
          check: true,
        });

        Vitest.expect(Renderers.sync(drift)).toBe(
          [
            `Checked ${sandbox.checkout} → ${sandbox.workspace}`,
            'Updated (1)',
            '  alpha',
            'Unchanged (1)',
            '  beta',
            '',
            '1 updated · 1 unchanged',
            '✗ drift — 1 skill would change.',
          ].join('\n'),
        );
      }),
    ),
  );
});

Vitest.describe('slash sync end to end', () => {
  Vitest.it.effect(
    'copies every public skill file and never the internal skill',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          yield* Effect.all(
            [
              writeSkill(sandbox.checkout, 'alpha', { files: { 'CHANGELOG.md': '# changelog\n' } }),
              writeSkill(sandbox.checkout, 'secret', { internal: true }),
            ],
            { discard: true },
          );
          const { ui, messages } = recorder();

          yield* Slash.run(
            `sync --source ${sandbox.checkout} --target ${sandbox.workspace}`,
            ui,
            sandbox.workspace,
          );

          Vitest.expect(messages).toStrictEqual([
            [
              `Synced ${sandbox.checkout} → ${sandbox.workspace}`,
              'Created (1)',
              '  alpha',
              'Skipped (1)',
              '  secret — internal',
              '',
              '1 created · 1 skipped',
            ].join('\n'),
          ]);
          Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md')).toBe(
            skillFile('alpha'),
          );
          Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/CHANGELOG.md')).toBe(
            '# changelog\n',
          );
          Vitest.expect(
            yield* readAt(sandbox.workspace, '.agents/skills/secret/SKILL.md'),
          ).toBeUndefined();
          Vitest.expect(
            yield* pathExists(yield* join(yield* store(sandbox.workspace), 'secret')),
          ).toBe(false);
        }),
      ),
    20_000,
  );

  Vitest.it.effect(
    'is idempotent: a second run reports unchanged and leaves the store byte-identical',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          yield* writeSkill(sandbox.checkout, 'alpha', {
            files: { 'CHANGELOG.md': '# changelog\n' },
          });
          const first = recorder();
          yield* Slash.run(
            `sync --from ${sandbox.checkout} --dir ${sandbox.workspace}`,
            first.ui,
            sandbox.workspace,
          );
          const before = yield* contentsUnder(yield* store(sandbox.workspace));

          const second = recorder();
          yield* Slash.run(
            `sync --from ${sandbox.checkout} --dir ${sandbox.workspace}`,
            second.ui,
            sandbox.workspace,
          );

          Vitest.expect(second.messages).toStrictEqual([
            [
              `Synced ${sandbox.checkout} → ${sandbox.workspace}`,
              'Unchanged (1)',
              '  alpha',
              '',
              '1 unchanged',
            ].join('\n'),
          ]);
          Vitest.expect(yield* contentsUnder(yield* store(sandbox.workspace))).toStrictEqual(
            before,
          );
        }),
      ),
    20_000,
  );

  Vitest.it.effect(
    'reports drift under --check and writes nothing back',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          yield* writeSkill(sandbox.checkout, 'alpha');
          yield* Slash.run(
            `sync --from ${sandbox.checkout} --dir ${sandbox.workspace}`,
            recorder().ui,
            sandbox.workspace,
          );
          const target = yield* join(yield* store(sandbox.workspace), 'alpha', 'SKILL.md');
          yield* fs.writeFileString(target, 'tampered\n');
          const before = yield* fs.readFile(target);

          const { ui, messages } = recorder();

          const failure = yield* Slash.run(
            `sync --from ${sandbox.checkout} --dir ${sandbox.workspace} --check --verbose`,
            ui,
            sandbox.workspace,
          ).pipe(Effect.flip);

          Vitest.expect(messages).toStrictEqual([
            [
              `Checked ${sandbox.checkout} → ${sandbox.workspace}`,
              'Updated (1)',
              '  alpha',
              '    SKILL.md: updated',
              '',
              '1 updated',
              '✗ drift — 1 skill would change.',
            ].join('\n'),
          ]);
          Vitest.expect(failure).toBe('Re-run without --check to apply: /mf-skills sync');
          Vitest.expect(yield* fs.readFile(target)).toStrictEqual(before);
        }),
      ),
    20_000,
  );

  Vitest.it.effect(
    'resolves relative --from and --dir against the session cwd, not the process cwd',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          yield* writeSkill(sandbox.checkout, 'alpha');
          const { ui, messages } = recorder();

          yield* Slash.run('sync --source checkout --target .', ui, sandbox.root);

          Vitest.expect(messages).toHaveLength(1);
          Vitest.expect(messages[0]).toContain('Created (1)');
          Vitest.expect(messages[0]).toContain('  alpha');
          Vitest.expect(yield* readAt(sandbox.root, '.agents/skills/alpha/SKILL.md')).toBe(
            skillFile('alpha'),
          );
        }),
      ),
    20_000,
  );

  Vitest.it.effect(
    'treats --from= and --dir= as absent and interprets booleans from their value',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          yield* writeSkill(sandbox.checkout, 'alpha');

          const emptyDir = recorder();
          yield* Slash.run(
            `sync --from ${sandbox.checkout} --dir= --check=false --verbose=false`,
            emptyDir.ui,
            sandbox.workspace,
          );
          Vitest.expect(emptyDir.messages[0]).toContain('Created (1)');
          Vitest.expect(emptyDir.messages[0]).not.toContain('    SKILL.md:');
          Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md')).toBe(
            skillFile('alpha'),
          );

          const emptyFrom = recorder();

          const drift = yield* Slash.run(
            'sync --from= --dir . --check',
            emptyFrom.ui,
            sandbox.workspace,
          ).pipe(Effect.flip);

          Vitest.expect(emptyFrom.messages[0]).toContain('✗ drift');
          Vitest.expect(emptyFrom.messages[0]).not.toContain('✓ current.');
          Vitest.expect(drift).toBe('Re-run without --check to apply: /mf-skills sync');
        }),
      ),
    20_000,
  );

  Vitest.it.effect('refuses an empty source store on the slash surface', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* fs.makeDirectory(yield* store(sandbox.checkout), { recursive: true });

        const failure = yield* Slash.run(
          `sync --from ${sandbox.checkout} --dir ${sandbox.workspace}`,
          recorder().ui,
          sandbox.workspace,
        ).pipe(Effect.flip);

        Vitest.expect(failure).toContain('no skill directories');
        Vitest.expect(failure).toContain('--source <checkout>');
      }),
    ),
  );

  Vitest.it.effect('refuses a source store whose directories hold no SKILL.md', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        // The store exists and has a directory, so a name-count guard passes;
        // only the filtered outcomes can tell it holds no skill.
        yield* write(sandbox.checkout, '.agents/skills/notes/README.md', '# notes\n');

        const failure = yield* Slash.run(
          `sync --from ${sandbox.checkout} --dir ${sandbox.workspace} --check`,
          recorder().ui,
          sandbox.workspace,
        ).pipe(Effect.flip);

        Vitest.expect(failure).toContain('no skill directories');
        Vitest.expect(failure).toContain(yield* store(sandbox.checkout));
        Vitest.expect(failure).toContain('--source <checkout>');
        Vitest.expect(failure).not.toContain('current');
      }),
    ),
  );
});

Vitest.describe('mf skills sync binary', () => {
  Vitest.it.effect(
    'exits 0 on a clean run, 1 on --check drift, then 0 once current',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          yield* writeSkill(sandbox.checkout, 'alpha');
          const args = ['sync', '--source', sandbox.checkout, '--target', sandbox.workspace];
          const target = yield* join(yield* store(sandbox.workspace), 'alpha', 'SKILL.md');

          const clean = yield* runBinary(args);
          Vitest.expect(clean.status).toBe(0);
          Vitest.expect(clean.stdout).toContain('Created (1)');
          Vitest.expect(clean.stdout).toContain('  alpha');
          Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md')).toBe(
            skillFile('alpha'),
          );

          yield* fs.writeFileString(target, 'tampered\n');
          const before = yield* fs.readFile(target);
          const drift = yield* runBinary([...args, '--check', '--verbose']);
          Vitest.expect(drift.status).toBe(1);
          Vitest.expect(drift.stdout).toContain('Updated (1)');
          Vitest.expect(drift.stdout).toContain('    SKILL.md: updated');
          Vitest.expect(drift.stdout).toContain('✗ drift — 1 skill would change.');
          Vitest.expect(drift.stdout).toContain('Re-run without --check to apply: mf skills sync');
          Vitest.expect(yield* fs.readFile(target)).toStrictEqual(before);

          Vitest.expect((yield* runBinary(args)).status).toBe(0);
          const current = yield* runBinary([...args, '--check']);
          Vitest.expect(current.status).toBe(0);
          Vitest.expect(current.stdout).toContain('✓ current.');
        }),
      ),
    30_000,
  );

  Vitest.it.effect(
    'refuses an unknown flag without running the command',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          yield* writeSkill(sandbox.checkout, 'alpha');

          const refused = yield* runBinary([
            'sync',
            '--from',
            sandbox.checkout,
            '--dir',
            sandbox.workspace,
            '--bogus',
          ]);

          Vitest.expect(refused.status).not.toBe(0);
          Vitest.expect(`${refused.stdout}${refused.stderr}`).toContain(
            'Unrecognized flag: --bogus',
          );
          Vitest.expect(refused.stdout).not.toContain('Created (');
          Vitest.expect(
            yield* pathExists(yield* join(yield* store(sandbox.workspace), 'alpha')),
          ).toBe(false);
        }),
      ),
    20_000,
  );

  Vitest.it.effect(
    'accepts --flag=value, including booleans, without a positional value',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          yield* writeSkill(sandbox.checkout, 'alpha');

          const check = yield* runBinary([
            'sync',
            `--source=${sandbox.checkout}`,
            `--target=${sandbox.workspace}`,
            '--check=true',
            '--verbose=true',
          ]);

          Vitest.expect(check.status).toBe(1);
          Vitest.expect(check.stdout).toContain('    SKILL.md: added');
          Vitest.expect(check.stdout).toContain('✗ drift');
          Vitest.expect(check.stdout).toContain('Re-run without --check to apply: mf skills sync');

          const written = yield* runBinary([
            'sync',
            `--source=${sandbox.checkout}`,
            `--target=${sandbox.workspace}`,
            '--check=false',
            '--verbose=false',
          ]);

          Vitest.expect(written.status).toBe(0);
          Vitest.expect(written.stdout).not.toContain('    SKILL.md:');
          Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md')).toBe(
            skillFile('alpha'),
          );
        }),
      ),
    30_000,
  );

  Vitest.it.effect(
    'accepts --from and --dir as aliases of --source and --target',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          yield* writeSkill(sandbox.checkout, 'alpha');

          const aliased = yield* runBinary([
            'sync',
            '--from',
            sandbox.checkout,
            '--dir',
            sandbox.workspace,
          ]);

          Vitest.expect(aliased.status).toBe(0);
          Vitest.expect(aliased.stdout).toContain('Created (1)');
          Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md')).toBe(
            skillFile('alpha'),
          );

          // `--source=` is absent, so the alias still applies gap-for-gap with
          // the slash parser.
          const emptyCanonical = yield* join(sandbox.root, 'empty-canonical-workspace');
          yield* fs.makeDirectory(emptyCanonical, { recursive: true });

          const viaAlias = yield* runBinary([
            'sync',
            '--source=',
            '--from',
            sandbox.checkout,
            '--target=',
            '--dir',
            emptyCanonical,
          ]);

          Vitest.expect(viaAlias.status).toBe(0);
          Vitest.expect(yield* readAt(emptyCanonical, '.agents/skills/alpha/SKILL.md')).toBe(
            skillFile('alpha'),
          );
        }),
      ),
    30_000,
  );

  Vitest.it.effect(
    'prefers the canonical --source and --target when an alias is also given',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const aliasCheckout = yield* join(sandbox.root, 'alias-checkout');
          const aliasWorkspace = yield* join(sandbox.root, 'alias-workspace');
          yield* Effect.all(
            [
              writeSkill(sandbox.checkout, 'canonical'),
              writeSkill(aliasCheckout, 'aliased'),
              fs.makeDirectory(aliasWorkspace, { recursive: true }),
            ],
            { discard: true },
          );

          const result = yield* runBinary([
            'sync',
            '--source',
            sandbox.checkout,
            '--from',
            aliasCheckout,
            '--target',
            sandbox.workspace,
            '--dir',
            aliasWorkspace,
          ]);

          Vitest.expect(result.status).toBe(0);
          Vitest.expect(result.stdout).toContain('  canonical');
          Vitest.expect(result.stdout).not.toContain('aliased');
          Vitest.expect(
            yield* pathExists(yield* join(yield* store(sandbox.workspace), 'canonical')),
          ).toBe(true);
          Vitest.expect(
            yield* pathExists(yield* join(yield* store(aliasWorkspace), 'aliased')),
          ).toBe(false);
        }),
      ),
    30_000,
  );

  Vitest.it.effect(
    'treats --from= as the default source and --dir= as the binary cwd',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          yield* writeSkill(sandbox.checkout, 'alpha');

          const explicitEmpty = yield* runBinary([
            'sync',
            '--from=',
            `--dir=${sandbox.workspace}`,
            '--check',
          ]);

          Vitest.expect(explicitEmpty.status).toBe(1);
          Vitest.expect(explicitEmpty.stdout).toContain('✗ drift');
          Vitest.expect(explicitEmpty.stdout).not.toContain('no skills store');
          Vitest.expect(explicitEmpty.stdout).not.toContain('✓ current.');

          const omitted = yield* runBinary(['sync', `--dir=${sandbox.workspace}`, '--check']);

          Vitest.expect(omitted.status).toBe(1);
          Vitest.expect(omitted.stdout).toContain('✗ drift');

          const dirEmpty = yield* runBinary(
            ['sync', `--from=${sandbox.checkout}`, '--dir='],
            sandbox.workspace,
          );

          Vitest.expect(dirEmpty.status).toBe(0);
          Vitest.expect(yield* readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md')).toBe(
            skillFile('alpha'),
          );
        }),
      ),
    30_000,
  );

  Vitest.it.effect('refuses an empty source store', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        yield* fs.makeDirectory(yield* store(sandbox.checkout), { recursive: true });

        const refused = yield* runBinary([
          'sync',
          `--from=${sandbox.checkout}`,
          `--dir=${sandbox.workspace}`,
        ]);

        Vitest.expect(refused.status).toBe(1);
        Vitest.expect(refused.stdout).toContain('no skill directories');
        Vitest.expect(refused.stdout).not.toContain('✓ current.');
      }),
    ),
  );

  Vitest.it.effect('refuses a source store whose directories hold no SKILL.md', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* write(sandbox.checkout, '.agents/skills/notes/README.md', '# notes\n');

        const refused = yield* runBinary([
          'sync',
          `--from=${sandbox.checkout}`,
          `--dir=${sandbox.workspace}`,
          '--check',
        ]);

        Vitest.expect(refused.status).toBe(1);
        Vitest.expect(refused.stdout).toContain('no skill directories');
        Vitest.expect(refused.stdout).not.toContain('✓ current.');
        Vitest.expect(yield* pathExists(yield* join(sandbox.workspace, '.agents'))).toBe(false);
      }),
    ),
  );

  Vitest.it.effect('refuses an uppercase boolean value exactly as the slash does', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* writeSkill(sandbox.checkout, 'alpha');
        const args = ['sync', `--from=${sandbox.checkout}`, `--dir=${sandbox.workspace}`];

        const binary = yield* runBinary([...args, '--check=FALSE']);
        Vitest.expect(binary.status).toBe(1);
        Vitest.expect(`${binary.stdout}${binary.stderr}`).toContain(
          'Invalid value for flag --check',
        );

        const slash = yield* Slash.run(
          `sync --from ${sandbox.checkout} --dir ${sandbox.workspace} --check=FALSE`,
          recorder().ui,
          sandbox.workspace,
        ).pipe(Effect.flip);

        Vitest.expect(slash).toBe(Slash.USAGE);
        Vitest.expect(
          yield* pathExists(yield* join(yield* store(sandbox.workspace), 'alpha')),
        ).toBe(false);
      }),
    ),
  );

  Vitest.it.effect(
    'refuses a path flag with no value exactly as the slash does',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          const flags = ['--source', '--target', '--from', '--dir'];

          for (const flag of flags) {
            const binary = yield* runBinary(['sync', flag]);
            Vitest.expect(binary.status).toBe(1);
            Vitest.expect(`${binary.stdout}${binary.stderr}`).toContain(
              `Missing value for flag ${flag}`,
            );

            const { ui, messages } = recorder();
            const slash = yield* Slash.run(`sync ${flag}`, ui, sandbox.workspace).pipe(Effect.flip);
            Vitest.expect(slash).toBe(Slash.USAGE);
            Vitest.expect(messages).toStrictEqual([]);
            Vitest.expect(
              yield* pathExists(yield* join(yield* store(sandbox.workspace), 'alpha')),
            ).toBe(false);
          }
        }),
      ),
    30_000,
  );
});

Vitest.describe('sync front-end parity', () => {
  Vitest.it.effect(
    'the binary and the slash command print the same report for the same store',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          yield* Effect.all(
            [
              writeSkill(sandbox.checkout, 'alpha', { files: { 'CHANGELOG.md': '# one\n' } }),
              writeSkill(sandbox.checkout, 'secret', { internal: true }),
            ],
            { discard: true },
          );
          const args = ['sync', '--from', sandbox.checkout, '--dir', sandbox.workspace];
          Vitest.expect((yield* runBinary(args)).status).toBe(0);

          const binary = yield* runBinary([...args, '--check', '--verbose']);
          Vitest.expect(binary.status).toBe(0);

          const { ui, messages } = recorder();
          yield* Slash.run(
            `sync --from ${sandbox.checkout} --dir ${sandbox.workspace} --check --verbose`,
            ui,
            sandbox.workspace,
          );

          Vitest.expect(messages).toHaveLength(1);
          Vitest.expect(messages[0]?.trimEnd()).toBe(binary.stdout.trimEnd());
          Vitest.expect(binary.stdout).toContain('Unchanged (1)');
          Vitest.expect(binary.stdout).toContain('    CHANGELOG.md: unchanged');
        }),
      ),
    30_000,
  );

  Vitest.it.effect(
    'the binary and the slash command agree on boolean values and their reports',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          yield* writeSkill(sandbox.checkout, 'alpha');
          const checkedWorkspace = yield* join(sandbox.root, 'checked-workspace');
          const binaryWorkspace = yield* join(sandbox.root, 'binary-workspace');
          const slashWorkspace = yield* join(sandbox.root, 'slash-workspace');
          yield* Effect.all(
            [
              fs.makeDirectory(checkedWorkspace, { recursive: true }),
              fs.makeDirectory(binaryWorkspace, { recursive: true }),
              fs.makeDirectory(slashWorkspace, { recursive: true }),
            ],
            { discard: true },
          );

          // Same store, same flags, both report-only: the report bytes match.
          const binaryCheck = yield* runBinary([
            'sync',
            `--source=${sandbox.checkout}`,
            `--target=${checkedWorkspace}`,
            '--check=true',
            '--verbose=false',
          ]);

          Vitest.expect(binaryCheck.status).toBe(1);
          Vitest.expect(binaryCheck.stdout).not.toContain('    SKILL.md:');

          const { ui, messages } = recorder();
          yield* Slash.run(
            `sync --source=${sandbox.checkout} --target=${checkedWorkspace} --check=true --verbose=false`,
            ui,
            checkedWorkspace,
          ).pipe(Effect.flip);

          Vitest.expect(messages).toHaveLength(1);
          Vitest.expect(binaryCheck.stdout.trimEnd().startsWith(messages[0]?.trimEnd() ?? '')).toBe(
            true,
          );
          Vitest.expect(messages[0]).not.toContain('    SKILL.md:');

          // `--check=false` writes on both surfaces.
          const binary = yield* runBinary([
            'sync',
            `--source=${sandbox.checkout}`,
            `--target=${binaryWorkspace}`,
            '--check=false',
            '--verbose=false',
          ]);

          Vitest.expect(binary.status).toBe(0);
          Vitest.expect(binary.stdout).not.toContain('    SKILL.md:');

          yield* Slash.run(
            `sync --from=${sandbox.checkout} --dir=${slashWorkspace} --check=false --verbose=false`,
            recorder().ui,
            slashWorkspace,
          );

          Vitest.expect(yield* readAt(binaryWorkspace, '.agents/skills/alpha/SKILL.md')).toBe(
            skillFile('alpha'),
          );
          Vitest.expect(yield* readAt(slashWorkspace, '.agents/skills/alpha/SKILL.md')).toBe(
            skillFile('alpha'),
          );
        }),
      ),
    30_000,
  );

  Vitest.it('parses all four flags in --flag value form', () => {
    Vitest.expect(
      Slash.parseCliArgs('sync --source /tmp/checkout --target /tmp/work --check --verbose'),
    ).toStrictEqual({
      kind: 'Sync',
      source: '/tmp/checkout',
      target: '/tmp/work',
      check: true,
      verbose: true,
    });
  });

  Vitest.it('parses all four flags in --flag=value form', () => {
    Vitest.expect(
      Slash.parseCliArgs(
        'sync --source=/tmp/checkout --target=/tmp/work --check=true --verbose=true',
      ),
    ).toStrictEqual({
      kind: 'Sync',
      source: '/tmp/checkout',
      target: '/tmp/work',
      check: true,
      verbose: true,
    });
  });

  Vitest.it('folds --from and --dir into source and target', () => {
    Vitest.expect(
      Slash.parseCliArgs('sync --from /tmp/checkout --dir /tmp/work --check --verbose'),
    ).toStrictEqual({
      kind: 'Sync',
      source: '/tmp/checkout',
      target: '/tmp/work',
      check: true,
      verbose: true,
    });
    Vitest.expect(Slash.parseCliArgs('sync --from=/tmp/checkout --dir=/tmp/work')).toStrictEqual({
      kind: 'Sync',
      source: '/tmp/checkout',
      target: '/tmp/work',
      check: false,
      verbose: false,
    });
  });

  Vitest.it('prefers the canonical name when an alias is also given', () => {
    Vitest.expect(
      Slash.parseCliArgs(
        'sync --source /canonical-source --from /alias-source --target /canonical-target --dir /alias-target',
      ),
    ).toStrictEqual({
      kind: 'Sync',
      source: '/canonical-source',
      target: '/canonical-target',
      check: false,
      verbose: false,
    });
    // Reversed order: source/target still win over the aliases.
    Vitest.expect(
      Slash.parseCliArgs(
        'sync --from /alias-source --source=/canonical-source --dir=/alias-target --target=/canonical-target',
      ),
    ).toStrictEqual({
      kind: 'Sync',
      source: '/canonical-source',
      target: '/canonical-target',
      check: false,
      verbose: false,
    });
    // An empty canonical flag is absent, so the alias still applies.
    Vitest.expect(
      Slash.parseCliArgs('sync --source= --from /alias-source --target= --dir /alias-target'),
    ).toStrictEqual({
      kind: 'Sync',
      source: '/alias-source',
      target: '/alias-target',
      check: false,
      verbose: false,
    });
  });

  Vitest.it('parses false booleans in both value forms', () => {
    Vitest.expect(
      Slash.parseCliArgs(
        'sync --source=/tmp/checkout --target=/tmp/work --check=false --verbose=false',
      ),
    ).toStrictEqual({
      kind: 'Sync',
      source: '/tmp/checkout',
      target: '/tmp/work',
      check: false,
      verbose: false,
    });
    Vitest.expect(Slash.parseCliArgs('sync --check false --verbose true')).toStrictEqual({
      kind: 'Sync',
      source: undefined,
      target: undefined,
      check: false,
      verbose: true,
    });
    Vitest.expect(Slash.parseCliArgs('sync --check true')).toStrictEqual({
      kind: 'Sync',
      source: undefined,
      target: undefined,
      check: true,
      verbose: false,
    });
  });

  Vitest.it('marks a malformed sync invocation invalid rather than plain help', () => {
    Vitest.expect(Slash.parseCliArgs('sync --check=bogus')).toStrictEqual({
      kind: 'Help',
      invalid: true,
    });
    Vitest.expect(Slash.parseCliArgs('sync --check=')).toStrictEqual({
      kind: 'Help',
      invalid: true,
    });
    // `effect/cli` matches boolean spellings exactly; uppercase is not `false`.
    Vitest.expect(Slash.parseCliArgs('sync --check=FALSE')).toStrictEqual({
      kind: 'Help',
      invalid: true,
    });
    Vitest.expect(Slash.parseCliArgs('sync --check=TRUE')).toStrictEqual({
      kind: 'Help',
      invalid: true,
    });
    Vitest.expect(Slash.parseCliArgs('sync --check=false')).toStrictEqual({
      kind: 'Sync',
      source: undefined,
      target: undefined,
      check: false,
      verbose: false,
    });
    // A path flag with no value is `Missing value for flag` on the binary.
    Vitest.expect(Slash.parseCliArgs('sync --source')).toStrictEqual({
      kind: 'Help',
      invalid: true,
    });
    Vitest.expect(Slash.parseCliArgs('sync --target')).toStrictEqual({
      kind: 'Help',
      invalid: true,
    });
    Vitest.expect(Slash.parseCliArgs('sync --from')).toStrictEqual({
      kind: 'Help',
      invalid: true,
    });
    Vitest.expect(Slash.parseCliArgs('sync --source /tmp/checkout --dir')).toStrictEqual({
      kind: 'Help',
      invalid: true,
    });
  });

  Vitest.it('falls back to help on an unknown flag', () => {
    Vitest.expect(Slash.parseCliArgs('sync --from /tmp/checkout --bogus x')).toStrictEqual({
      kind: 'Help',
      invalid: true,
    });
  });

  Vitest.it.effect('fails a malformed sync invocation instead of reporting success', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* writeSkill(sandbox.checkout, 'alpha');
        const { ui, messages } = recorder();

        const failure = yield* Slash.run(
          // Uppercase false would write on a lowercasing parser; the binary
          // refuses it, so the slash must refuse too.
          `sync --from ${sandbox.checkout} --dir ${sandbox.workspace} --check=FALSE`,
          ui,
          sandbox.workspace,
        ).pipe(Effect.flip);

        Vitest.expect(failure).toBe(Slash.USAGE);
        Vitest.expect(messages).toStrictEqual([]);
        Vitest.expect(
          yield* pathExists(yield* join(yield* store(sandbox.workspace), 'alpha')),
        ).toBe(false);
      }),
    ),
  );

  Vitest.it.effect('keeps plain help successful for the caller who asked for it', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        for (const args of ['', 'wat', 'help']) {
          const { ui, messages } = recorder();
          yield* Slash.run(args, ui, sandbox.workspace);
          Vitest.expect(messages).toStrictEqual([Slash.USAGE]);
        }
      }),
    ),
  );
});
