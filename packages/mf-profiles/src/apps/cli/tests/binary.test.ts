import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Path, Stream } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { ChildProcess } from 'effect/process';

/**
 * The real `mf profiles show --section` through the root `apps/cli` binary: the raw Markdown section
 * on stdout, and the failed-check exit with its `fix:` line when the heading or profile is missing.
 */

/** Spawn `mf profiles <args>` with the update check opted out and collect its output. */
const run = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const main = path.resolve(import.meta.dirname, '../../../../../../apps/cli/src/main.ts');

    const handle = yield* ChildProcess.make('bun', ['run', main, 'profiles', ...args], {
      env: { MONTFLOW_NO_UPDATE_CHECK: '1' },
      extendEnv: true,
    });

    const [stdout, stderr, status] = yield* Effect.all(
      [
        handle.stdout.pipe(Stream.decodeText(), Stream.mkString),
        handle.stderr.pipe(Stream.decodeText(), Stream.mkString),
        handle.exitCode,
      ],
      { concurrency: 'unbounded' },
    );

    return { status, stdout, stderr };
  }).pipe(Effect.scoped);

const PROFILE = [
  '---',
  'name: good',
  'description: Does X.',
  '---',
  '',
  '# good',
  '',
  '## Instructions',
  '',
  'Do X.',
  '',
  '## Review Checklist',
  '',
  '- [ ] Done',
  '',
].join('\n');

/** Runs `use` against a fresh temp root with one profile, removed when the effect ends. */
const withRoot = <A, E, R>(use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-profiles-section-' });
    const dir = path.join(root, '.agents', '@montflow', 'profiles', 'good');
    yield* fs.makeDirectory(dir, { recursive: true });
    yield* fs.writeFileString(path.join(dir, 'PROFILE.md'), PROFILE);

    return yield* use(root);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

Vitest.describe('mf profiles show --section through the CLI', () => {
  Vitest.it.effect('prints the named Markdown section as written', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        const instructions = yield* run([
          'show',
          'good',
          '--section',
          'instructions',
          '--dir',
          root,
        ]);

        Vitest.expect(instructions.status).toBe(0);
        Vitest.expect(instructions.stdout).toBe('## Instructions\n\nDo X.\n');

        const checklist = yield* run([
          'show',
          'good',
          '--section',
          'Review Checklist',
          '--dir',
          root,
        ]);

        Vitest.expect(checklist.status).toBe(0);
        Vitest.expect(checklist.stdout).toBe('## Review Checklist\n\n- [ ] Done\n');
      }),
    ),
  );

  Vitest.it.effect('fails with a fix line when the heading is missing', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        const missing = yield* run(['show', 'good', '--section', 'Nope', '--dir', root]);
        Vitest.expect(missing.status).toBe(1);
        Vitest.expect(missing.stdout).toBe('');
        Vitest.expect(missing.stderr).toContain('no section "Nope" in good');
        Vitest.expect(missing.stderr).toContain('fix: mf profiles show good');
      }),
    ),
  );

  Vitest.it.effect('fails when the profile is unknown', () =>
    withRoot((root) =>
      Effect.gen(function* () {
        const unknown = yield* run(['show', 'absent', '--section', 'Instructions', '--dir', root]);
        Vitest.expect(unknown.status).toBe(1);
        Vitest.expect(unknown.stderr).toContain("Unknown profile 'absent'.");
      }),
    ),
  );
});
