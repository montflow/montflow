import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Schema, Stream } from 'effect';
import { ChildProcess } from 'effect/process';
import { INSTALLABLE_DOMAINS } from '../../registry/domains.ts';

const cli = `${import.meta.dirname}/../../main.ts`;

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
});
