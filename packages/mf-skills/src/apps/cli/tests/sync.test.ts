import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Effect } from 'effect';
import * as Vitest from '@effect/vitest';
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

/** One temp area: the checkout to read and the workspace to write. */
interface Sandbox {
  readonly root: string;
  readonly checkout: string;
  readonly workspace: string;
}

/** A sandbox root's `.agents/skills` store. */
const store = (root: string): string => join(root, '.agents', 'skills');

/** Build a throwaway checkout + workspace pair and remove both afterwards. */
const withSandbox = <A, E>(use: (sandbox: Sandbox) => Effect.Effect<A, E>): Effect.Effect<A, E> =>
  Effect.acquireUseRelease(
    Effect.promise(async () => {
      const root = await mkdtemp(join(tmpdir(), 'mf-skills-cli-sync-'));
      const checkout = join(root, 'checkout');
      const workspace = join(root, 'workspace');
      await mkdir(checkout, { recursive: true });
      await mkdir(workspace, { recursive: true });
      return { root, checkout, workspace };
    }),
    use,
    (sandbox) =>
      Effect.promise(() =>
        rm(sandbox.root, { recursive: true, force: true }).then(() => undefined),
      ),
  );

/** Write one fixture file, creating its parent directories. */
const write = (root: string, relative: string, contents: string | Uint8Array): Promise<void> => {
  const file = join(root, relative);
  return mkdir(dirname(file), { recursive: true }).then(() => writeFile(file, contents));
};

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
): Promise<void> => {
  const base = `.agents/skills/${name}`;
  return write(root, `${base}/SKILL.md`, skillFile(name, options.internal === true ? INTERNAL : ''))
    .then(() =>
      Promise.all(
        Object.entries(options.files ?? {}).map(([file, contents]) =>
          write(root, `${base}/${file}`, contents),
        ),
      ),
    )
    .then(() => undefined);
};

/** One fixture file's text, or undefined when it is absent. */
const readAt = (root: string, relative: string): Promise<string | undefined> =>
  readFile(join(root, relative), 'utf8').then(
    (text) => text,
    () => undefined,
  );

/** True when a path exists. */
const pathExists = (target: string): Promise<boolean> =>
  stat(target).then(
    () => true,
    () => false,
  );

/** Every entry under a directory: base64 bytes per file, `<dir>` per directory. */
const contentsUnder = async (root: string): Promise<Record<string, string>> => {
  const entries = (await readdir(root, { recursive: true })).toSorted();
  const pairs = await Promise.all(
    entries.map(async (entry) => {
      const bytes = await readFile(join(root, entry)).catch(() => undefined);
      return [entry, bytes === undefined ? '<dir>' : bytes.toString('base64')] as const;
    }),
  );
  return Object.fromEntries(pairs);
};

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

Vitest.describe('Renderers.sync', () => {
  Vitest.it.effect('groups skills by outcome, in order, and omits empty groups', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          Promise.all([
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
          ]),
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
            `Synced ${sandbox.checkout} \u2192 ${sandbox.workspace}`,
            'Created (1)',
            '  alpha',
            'Updated (1)',
            '  beta',
            'Unchanged (1)',
            '  gamma',
            'Skipped (1)',
            '  secret \u2014 internal',
            '',
            '1 created \u00b7 1 updated \u00b7 1 unchanged \u00b7 1 skipped',
          ].join('\n'),
        );
      }),
    ),
  );

  Vitest.it.effect('adds a file line per source file only under verbose', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          Promise.all([
            writeSkill(sandbox.checkout, 'alpha', {
              files: { 'CHANGELOG.md': '# new\n' },
            }),
            writeSkill(sandbox.checkout, 'secret', { internal: true }),
            write(sandbox.workspace, '.agents/skills/alpha/SKILL.md', skillFile('alpha')),
            write(sandbox.workspace, '.agents/skills/alpha/CHANGELOG.md', '# old\n'),
          ]),
        );

        const result = yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });
        Vitest.expect(result.skills.map((skill) => skill.name)).toStrictEqual(['alpha', 'secret']);

        Vitest.expect(Renderers.sync(result).split('\n')).toStrictEqual([
          `Synced ${sandbox.checkout} \u2192 ${sandbox.workspace}`,
          'Updated (1)',
          '  alpha',
          'Skipped (1)',
          '  secret \u2014 internal',
          '',
          '1 updated \u00b7 1 skipped',
        ]);
        Vitest.expect(Renderers.sync(result, { verbose: true })).toBe(
          [
            `Synced ${sandbox.checkout} \u2192 ${sandbox.workspace}`,
            'Updated (1)',
            '  alpha',
            '    CHANGELOG.md: updated',
            '    SKILL.md: unchanged',
            'Skipped (1)',
            '  secret \u2014 internal',
            '',
            '1 updated \u00b7 1 skipped',
          ].join('\n'),
        );
      }),
    ),
  );
  Vitest.it.effect('renders a check verdict for current and drifted stores', () =>
    withSandbox((sandbox) =>
      Effect.gen(function* () {
        yield* Effect.promise(() =>
          Promise.all([
            writeSkill(sandbox.checkout, 'alpha'),
            writeSkill(sandbox.checkout, 'beta'),
          ]),
        );
        yield* Sync.runSync({ from: sandbox.checkout, dir: sandbox.workspace });

        const current = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
          check: true,
        });
        Vitest.expect(Renderers.sync(current)).toBe(
          [
            `Checked ${sandbox.checkout} \u2192 ${sandbox.workspace}`,
            'Unchanged (2)',
            '  alpha',
            '  beta',
            '',
            '2 unchanged',
            '\u2713 current.',
          ].join('\n'),
        );

        yield* Effect.promise(() =>
          write(sandbox.workspace, '.agents/skills/alpha/SKILL.md', 'tampered\n'),
        );
        const drift = yield* Sync.runSync({
          from: sandbox.checkout,
          dir: sandbox.workspace,
          check: true,
        });
        Vitest.expect(Renderers.sync(drift)).toBe(
          [
            `Checked ${sandbox.checkout} \u2192 ${sandbox.workspace}`,
            'Updated (1)',
            '  alpha',
            'Unchanged (1)',
            '  beta',
            '',
            '1 updated \u00b7 1 unchanged',
            '\u2717 drift \u2014 1 skill would change.',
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
          yield* Effect.promise(() =>
            Promise.all([
              writeSkill(sandbox.checkout, 'alpha', { files: { 'CHANGELOG.md': '# changelog\n' } }),
              writeSkill(sandbox.checkout, 'secret', { internal: true }),
            ]),
          );
          const { ui, messages } = recorder();

          yield* Slash.run(
            `sync --source ${sandbox.checkout} --target ${sandbox.workspace}`,
            ui,
            sandbox.workspace,
          );

          Vitest.expect(messages).toStrictEqual([
            [
              `Synced ${sandbox.checkout} \u2192 ${sandbox.workspace}`,
              'Created (1)',
              '  alpha',
              'Skipped (1)',
              '  secret \u2014 internal',
              '',
              '1 created \u00b7 1 skipped',
            ].join('\n'),
          ]);
          Vitest.expect(
            yield* Effect.promise(() => readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md')),
          ).toBe(skillFile('alpha'));
          Vitest.expect(
            yield* Effect.promise(() =>
              readAt(sandbox.workspace, '.agents/skills/alpha/CHANGELOG.md'),
            ),
          ).toBe('# changelog\n');
          Vitest.expect(
            yield* Effect.promise(() =>
              readAt(sandbox.workspace, '.agents/skills/secret/SKILL.md'),
            ),
          ).toBeUndefined();
          Vitest.expect(
            yield* Effect.promise(() => pathExists(join(store(sandbox.workspace), 'secret'))),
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
          yield* Effect.promise(() =>
            writeSkill(sandbox.checkout, 'alpha', { files: { 'CHANGELOG.md': '# changelog\n' } }),
          );
          const first = recorder();
          yield* Slash.run(
            `sync --from ${sandbox.checkout} --dir ${sandbox.workspace}`,
            first.ui,
            sandbox.workspace,
          );
          const before = yield* Effect.promise(() => contentsUnder(store(sandbox.workspace)));

          const second = recorder();
          yield* Slash.run(
            `sync --from ${sandbox.checkout} --dir ${sandbox.workspace}`,
            second.ui,
            sandbox.workspace,
          );

          Vitest.expect(second.messages).toStrictEqual([
            [
              `Synced ${sandbox.checkout} \u2192 ${sandbox.workspace}`,
              'Unchanged (1)',
              '  alpha',
              '',
              '1 unchanged',
            ].join('\n'),
          ]);
          Vitest.expect(
            yield* Effect.promise(() => contentsUnder(store(sandbox.workspace))),
          ).toStrictEqual(before);
        }),
      ),
    20_000,
  );

  Vitest.it.effect(
    'reports drift under --check and writes nothing back',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          yield* Effect.promise(() => writeSkill(sandbox.checkout, 'alpha'));
          yield* Slash.run(
            `sync --from ${sandbox.checkout} --dir ${sandbox.workspace}`,
            recorder().ui,
            sandbox.workspace,
          );
          const target = join(store(sandbox.workspace), 'alpha', 'SKILL.md');
          yield* Effect.promise(() => writeFile(target, 'tampered\n'));
          const before = yield* Effect.promise(() => readFile(target));

          const { ui, messages } = recorder();
          const failure = yield* Slash.run(
            `sync --from ${sandbox.checkout} --dir ${sandbox.workspace} --check --verbose`,
            ui,
            sandbox.workspace,
          ).pipe(Effect.flip);

          Vitest.expect(messages).toStrictEqual([
            [
              `Checked ${sandbox.checkout} \u2192 ${sandbox.workspace}`,
              'Updated (1)',
              '  alpha',
              '    SKILL.md: updated',
              '',
              '1 updated',
              '\u2717 drift \u2014 1 skill would change.',
            ].join('\n'),
          ]);
          Vitest.expect(failure).toBe('Re-run without --check to apply: /mf-skills sync');
          Vitest.expect((yield* Effect.promise(() => readFile(target))).equals(before)).toBe(true);
        }),
      ),
    20_000,
  );

  Vitest.it.effect(
    'resolves relative --from and --dir against the session cwd, not the process cwd',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          yield* Effect.promise(() => writeSkill(sandbox.checkout, 'alpha'));
          const { ui, messages } = recorder();

          yield* Slash.run('sync --source checkout --target .', ui, sandbox.root);

          Vitest.expect(messages).toHaveLength(1);
          Vitest.expect(messages[0]).toContain('Created (1)');
          Vitest.expect(messages[0]).toContain('  alpha');
          Vitest.expect(
            yield* Effect.promise(() => readAt(sandbox.root, '.agents/skills/alpha/SKILL.md')),
          ).toBe(skillFile('alpha'));
        }),
      ),
    20_000,
  );

  Vitest.it.effect(
    'treats --from= and --dir= as absent and interprets booleans from their value',
    () =>
      withSandbox((sandbox) =>
        Effect.gen(function* () {
          yield* Effect.promise(() => writeSkill(sandbox.checkout, 'alpha'));

          const emptyDir = recorder();
          yield* Slash.run(
            `sync --from ${sandbox.checkout} --dir= --check=false --verbose=false`,
            emptyDir.ui,
            sandbox.workspace,
          );
          Vitest.expect(emptyDir.messages[0]).toContain('Created (1)');
          Vitest.expect(emptyDir.messages[0]).not.toContain('    SKILL.md:');
          Vitest.expect(
            yield* Effect.promise(() => readAt(sandbox.workspace, '.agents/skills/alpha/SKILL.md')),
          ).toBe(skillFile('alpha'));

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
        yield* Effect.promise(() => mkdir(store(sandbox.checkout), { recursive: true }));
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
        yield* Effect.promise(() =>
          write(sandbox.checkout, '.agents/skills/notes/README.md', '# notes\n'),
        );
        const failure = yield* Slash.run(
          `sync --from ${sandbox.checkout} --dir ${sandbox.workspace} --check`,
          recorder().ui,
          sandbox.workspace,
        ).pipe(Effect.flip);

        Vitest.expect(failure).toContain('no skill directories');
        Vitest.expect(failure).toContain(store(sandbox.checkout));
        Vitest.expect(failure).toContain('--source <checkout>');
        Vitest.expect(failure).not.toContain('current');
      }),
    ),
  );
});

Vitest.describe('sync slash parser', () => {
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
        yield* Effect.promise(() => writeSkill(sandbox.checkout, 'alpha'));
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
          yield* Effect.promise(() => pathExists(join(store(sandbox.workspace), 'alpha'))),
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
