import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Schema, Stream } from 'effect';
import { ChildProcess } from 'effect/process';
import manifest from '../../../package.json' with { type: 'json' };
import { CONFIG_FILE, LOCK_FILE, SCHEMA_REF, readConfig } from '../../config/index.js';
import { INSTALLABLE_DOMAINS } from '../../registry/domains.ts';

const cli = `${import.meta.dirname}/../../main.ts`;

const checkout = `${import.meta.dirname}/../../../../..`;

const command = (cwd: string, program: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const child = yield* ChildProcess.make(program, args, { cwd });

    const [stdout, stderr, exitCode] = yield* Effect.all(
      [
        child.stdout.pipe(Stream.decodeText(), Stream.mkString),
        child.stderr.pipe(Stream.decodeText(), Stream.mkString),
        child.exitCode,
      ],
      { concurrency: 'unbounded' },
    );

    return { stdout, stderr, exitCode };
  }).pipe(Effect.scoped);

const setup = (root: string, ...args: ReadonlyArray<string>) =>
  command(root, 'bun', [cli, '--no-update-check', 'setup', ...args]);

const repo = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-setup-' });
  const initialized = yield* command(root, 'git', ['init', '--quiet']);

  Vitest.expect(initialized.exitCode).toBe(0);

  return root;
});

/** Write each repo-relative file under `root`. */
const writeFiles = (root: string, files: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    for (const [file, text] of Object.entries(files)) {
      yield* fs.makeDirectory(path.dirname(path.join(root, file)), { recursive: true });
      yield* fs.writeFileString(path.join(root, file), text);
    }
  });

const records = Schema.decodeUnknownSync(
  Schema.fromJsonString(
    Schema.Array(
      Schema.Struct({
        phase: Schema.String,
        target: Schema.String,
        status: Schema.String,
        detail: Schema.String,
      }),
    ),
  ),
);

Vitest.layer(NodeServices.layer)('mf setup', (it) => {
  it.effect('discovers installable registry domains and previews their setup without writing', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* repo;
      const discovery = yield* setup(root, '--list', '--json');

      Vitest.expect(discovery.exitCode).toBe(0);
      Vitest.expect(
        records(discovery.stdout)
          .filter((row) => row.phase === 'domain')
          .map((row) => row.target),
      ).toEqual(INSTALLABLE_DOMAINS.map((spec) => spec.id));

      const plan = yield* setup(
        root,
        '--plan',
        '--domains',
        'playbooks,wiki,worktree',
        '--claude-skills',
        '--pm',
        'npm',
        '--json',
      );

      Vitest.expect(plan.exitCode).toBe(0);
      Vitest.expect(plan.stdout).not.toContain('traits');
      Vitest.expect(records(plan.stdout)).toEqual(
        Vitest.expect.arrayContaining([
          Vitest.expect.objectContaining({ target: 'mode', detail: 'mf mode doctor' }),
          Vitest.expect.objectContaining({ target: 'wiki', phase: 'verify' }),
          Vitest.expect.objectContaining({
            target: 'worktree',
            detail: Vitest.expect.stringContaining('postinstall'),
          }),
          Vitest.expect.objectContaining({ target: '.claude/skills', status: 'planned' }),
        ]),
      );
      Vitest.expect(yield* fs.readDirectory(root)).toEqual(['.git']);
    }).pipe(Effect.scoped),
  );

  it.effect('plans the selected trait packs without Mode or other domains', () =>
    Effect.gen(function* () {
      const root = yield* repo;
      const missing = yield* setup(root, '--plan', '--domains', 'traits');
      Vitest.expect(missing.exitCode).toBe(1);
      Vitest.expect(missing.stderr).toContain('--traits-packs effect or --traits-packs none');

      const plan = yield* setup(
        root,
        '--plan',
        '--domains',
        'traits',
        '--traits-packs',
        'effect',
        '--json',
      );

      Vitest.expect(plan.exitCode).toBe(0);
      Vitest.expect(plan.stdout).toContain('@montflow/traits');
      Vitest.expect(plan.stdout).not.toContain('@montflow/mode');
      Vitest.expect(plan.stdout).not.toContain('@montflow/skills');
      Vitest.expect(plan.stdout).toContain('mf traits doctor');
      Vitest.expect(plan.stdout).toContain('mf traits verify');
      const config = records(plan.stdout).find(({ target }) => target === CONFIG_FILE);
      Vitest.expect(config?.detail).toContain('"coding": true');
      Vitest.expect(config?.detail).toContain('"effect": true');

      yield* writeFiles(root, { [CONFIG_FILE]: '{"traits":{"pack":{"effect":false}}}' });
      const rerun = yield* setup(root, '--plan', '--domains', 'traits', '--json');
      Vitest.expect(rerun.exitCode).toBe(0);
      Vitest.expect(
        records(rerun.stdout).find(({ target }) => target === CONFIG_FILE)?.detail,
      ).toContain('"effect": false');
    }).pipe(Effect.scoped),
  );

  it.effect('reports invalid or missing agent inputs without invoking the wizard', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* repo;

      for (const args of [
        [],
        ['--apply'],
        ['--apply', '--domains', 'wiki', '--fields', 'unknown'],
        ['--apply', '--domains', 'model-fallback'],
        ['--apply', '--domains', 'wiki', '--role', 'feature=codex:gpt-5.5'],
        ['--apply', '--domains', 'references', '--reference', 'https://example.org/repo.git'],
      ]) {
        const result = yield* setup(root, ...args);
        Vitest.expect(result.exitCode).toBe(2);
        Vitest.expect(result.stderr).toContain('fix:');
      }

      Vitest.expect(yield* fs.readDirectory(root)).toEqual(['.git']);
    }).pipe(Effect.scoped),
  );

  it.effect('preserves an existing Claude skills directory before applying any changes', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* repo;
      const directory = path.join(root, '.claude/skills');
      yield* fs.makeDirectory(directory, { recursive: true });
      yield* fs.writeFileString(path.join(directory, 'custom.md'), 'project skill');

      const result = yield* setup(root, '--apply', '--domains', 'skills', '--claude-skills');

      Vitest.expect(result.exitCode).toBe(1);
      Vitest.expect(result.stderr).toContain('.claude/skills already exists');
      Vitest.expect(yield* fs.readFileString(path.join(directory, 'custom.md'))).toBe(
        'project skill',
      );
      Vitest.expect(yield* fs.exists(path.join(root, 'package.json'))).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect(
    'plans the flake warning, the pinned CLI, config.json, and lock.json without writing',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const root = yield* repo;

        yield* writeFiles(root, {
          'flake.nix': '{ outputs = { self }: { }; }\n',
          'package.json': '{}\n',
        });

        const plan = yield* setup(root, '--plan', '--domains', 'skills', '--pm', 'bun', '--json');
        const rows = records(plan.stdout);

        Vitest.expect(plan.exitCode).toBe(0);
        Vitest.expect(rows).toEqual(
          Vitest.expect.arrayContaining([
            Vitest.expect.objectContaining({
              target: 'flake.nix',
              status: 'warning',
              detail: Vitest.expect.stringContaining('exec "$repo_root/node_modules/.bin/mf" "$@"'),
            }),
            Vitest.expect.objectContaining({
              target: 'packages',
              detail: `bun add -d @montflow/cli@${manifest.version} --ignore-scripts`,
            }),
            Vitest.expect.objectContaining({
              target: CONFIG_FILE,
              detail: Vitest.expect.stringContaining(SCHEMA_REF),
            }),
            Vitest.expect.objectContaining({
              target: 'skills',
              detail: `mf skills doctor (writes ${LOCK_FILE})`,
            }),
          ]),
        );
        Vitest.expect((yield* fs.readDirectory(root)).toSorted()).toEqual([
          '.git',
          'flake.nix',
          'package.json',
        ]);

        yield* writeFiles(root, {
          'flake.nix': '{ mf = pkgs.writeShellScriptBin "mf" "exec mf"; }\n',
          'package.json': '{ "devDependencies": { "@montflow/cli": "1.0.0" } }\n',
        });

        const pinned = yield* setup(root, '--plan', '--domains', 'skills', '--pm', 'npm', '--json');
        const details = records(pinned.stdout).map((row) => row.detail);

        Vitest.expect(details).not.toContainEqual(Vitest.expect.stringContaining('flake.nix'));
        Vitest.expect(details).not.toContainEqual(Vitest.expect.stringContaining('@montflow/cli@'));
      }).pipe(Effect.scoped),
  );

  it.effect('writes --skills-exclude into config.json, and a rerun without it keeps it', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const root = yield* repo;

      yield* writeFiles(root, {
        '.gitignore': '/node_modules/\n',
        'package.json':
          '{ "devDependencies": { "@montflow/cli": "workspace:*", "@montflow/skills": "workspace:*" } }\n',
      });
      yield* fs.makeDirectory(path.join(root, 'node_modules/@montflow'), { recursive: true });

      for (const [name, source] of [
        ['cli', 'apps/cli'],
        ['skills', 'packages/mf-skills'],
      ] as const) {
        yield* fs.symlink(
          path.resolve(checkout, source),
          path.join(root, 'node_modules/@montflow', name),
        );
      }

      const first = yield* setup(
        root,
        '--apply',
        '--domains',
        'skills',
        '--skills-exclude',
        'group:effect',
        '--json',
      );

      Vitest.expect(first.stderr).toBe('');
      Vitest.expect(yield* readConfig(root)).toEqual({
        $schema: SCHEMA_REF,
        skills: { exclude: ['group:effect'] },
      });

      const written = yield* fs.readFileString(path.join(root, CONFIG_FILE));
      const rerun = yield* setup(root, '--apply', '--domains', 'skills', '--json');

      Vitest.expect(rerun.stderr).toBe('');
      Vitest.expect(yield* fs.readFileString(path.join(root, CONFIG_FILE))).toBe(written);
    }).pipe(Effect.scoped),
  );

  it.effect('refuses a repo still on montflow 0.x config', () =>
    Effect.gen(function* () {
      const root = yield* repo;

      yield* writeFiles(root, { '.agents/@montflow/worktree.json': '{}\n' });

      const result = yield* setup(root, '--plan', '--domains', 'skills');

      Vitest.expect(result.exitCode).toBe(1);
      Vitest.expect(result.stderr).toContain('Upgrading to 1.0');
    }).pipe(Effect.scoped),
  );
});
