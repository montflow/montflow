import { NodeServices } from '@effect/platform-node';
import { Effect, FileSystem, Path, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import * as Vitest from '@effect/vitest';
import { Reference } from '../../../index.js';
import { exitFailed } from '@montflow/version/cli';
import { makeWorkspace, mkdirp, readText, removeTree, writeText } from './fixtures.js';

/** Read one CLI source file, for the "never calls process.exit" assertion. */
const source = (name: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const paths = yield* Path.Path;
    const file = yield* paths.fromFileUrl(new URL(`../${name}`, import.meta.url));

    return yield* fs.readFileString(file, 'utf8');
  });

/** Run the real binary through Bun and capture its bytes and exit code. */
const runCli = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const paths = yield* Path.Path;

    const main = yield* paths.fromFileUrl(
      new URL('../../../../../../apps/cli/src/main.ts', import.meta.url),
    );

    const child = yield* spawner.spawn(
      ChildProcess.make('bun', ['run', main, '--no-update-check', 'references', ...args], {
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      }),
    );

    const [stdout, stderr, code] = yield* Effect.all(
      [
        Stream.mkString(Stream.decodeText(child.stdout)),
        Stream.mkString(Stream.decodeText(child.stderr)),
        child.exitCode,
      ],
      { concurrency: 'unbounded' },
    );

    return { code, stdout, stderr };
  }).pipe(Effect.scoped, Effect.timeout(60_000), Effect.orDie);

/** A temporary store root that is removed when the test scope closes. */
const scopedRoot = (prefix: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.makeTempDirectoryScoped({ prefix });
  });

const nodeLive = NodeServices.layer;

Vitest.describe('mf references through the CLI', () => {
  Vitest.it.effect('marks a refusal as a non-zero exit without leaving the process', () =>
    Effect.gen(function* () {
      const before = process.exitCode;
      yield* exitFailed;
      Vitest.expect(process.exitCode).toBe(1);
      process.exitCode = before;
    }),
  );

  Vitest.it.effect('never calls process.exit in either front end', () =>
    Effect.gen(function* () {
      const [commandText, slashText, mainText, helpersText] = yield* Effect.all([
        source('command.apps.module.ts'),
        source('slash.apps.module.ts'),
        source('../../../../../apps/cli/src/main.ts'),
        source('../../../../version/src/modules/cli/command-helpers.module.ts'),
      ]);

      Vitest.expect(commandText).not.toContain('process.exit(');
      Vitest.expect(slashText).not.toContain('process.exit(');
      Vitest.expect(mainText).not.toContain('process.exit(');
      Vitest.expect(helpersText).not.toContain('process.exit(');
      Vitest.expect(helpersText).toContain('process.exitCode = 1');
    }).pipe(Effect.provide(nodeLive)),
  );

  Vitest.it.effect('exits non-zero on doctor drift and repairs without --check', () =>
    Effect.gen(function* () {
      const root = yield* scopedRoot('mf-references-bin-');

      const drift = yield* runCli(['doctor', '--check', '--dir', root]);
      Vitest.expect(drift.code).toBe(1);
      Vitest.expect(
        drift.stdout.split('\n').filter((line) => line.includes('status=failed')),
      ).toHaveLength(5);
      Vitest.expect(drift.stdout).toContain('check=store-root status=failed');
      Vitest.expect(drift.stderr).toContain('Reference workspace is not ready');
      const repair = yield* runCli(['doctor', '--dir', root]);
      Vitest.expect(repair.code).toBe(0);
      const after = yield* runCli(['doctor', '--check', '--dir', root]);
      Vitest.expect(after.code).toBe(0);
    }).pipe(Effect.scoped, Effect.provide(nodeLive)),
  );
});

Vitest.describe('mf references through the CLI end to end', () => {
  Vitest.it.effect('writes show output with no appended newline', () =>
    Effect.gen(function* () {
      const root = yield* scopedRoot('mf-references-bin-');
      const paths = yield* Path.Path;
      const dir = paths.join(root, Reference.STORE_DIR, 'alpha');

      const exact = Reference.encodeReferenceFile({
        reference: Reference.Reference.make({
          name: 'alpha',
          url: 'https://example.test/owner/alpha.git',
          purpose: 'Exact bytes fixture.',
          added: '2026-10-26',
        }),
        body: '\n# Notes',
      });

      yield* mkdirp(dir);
      yield* writeText(paths.join(dir, Reference.ENTRY_FILE), exact);

      const result = yield* runCli(['show', 'alpha', '--dir', root]);
      Vitest.expect(result.code).toBe(0);
      Vitest.expect(result.stdout).toBe(exact);
      Vitest.expect(result.stdout.length).toBe(Buffer.byteLength(exact));
      Vitest.expect(result.stdout.endsWith('\n')).toBe(false);
    }).pipe(Effect.scoped, Effect.provide(nodeLive)),
  );

  Vitest.it.effect('show --section prints one heading section, frontmatter excluded', () =>
    Effect.gen(function* () {
      const root = yield* scopedRoot('mf-references-bin-');
      const paths = yield* Path.Path;
      const dir = paths.join(root, Reference.STORE_DIR, 'alpha');

      const file = Reference.encodeReferenceFile({
        reference: Reference.Reference.make({
          name: 'alpha',
          url: 'https://example.test/owner/alpha.git',
          purpose: 'Section fixture.',
          added: '2026-10-26',
        }),
        body: '\n# Notes\nkept line\n\n## Sub\ndeep\n\n# Other\nlater\n',
      });

      yield* mkdirp(dir);
      yield* writeText(paths.join(dir, Reference.ENTRY_FILE), file);

      const result = yield* runCli(['show', 'alpha', '--section', 'Notes', '--dir', root]);
      Vitest.expect(result.code).toBe(0);
      Vitest.expect(result.stdout).toBe('# Notes\nkept line\n\n## Sub\ndeep\n');
    }).pipe(Effect.scoped, Effect.provide(nodeLive)),
  );

  Vitest.it.effect('refuses a traversal name end to end and leaks nothing', () =>
    Effect.gen(function* () {
      const root = yield* scopedRoot('mf-references-bin-');
      const paths = yield* Path.Path;
      const victim = paths.join(root, 'victim');
      yield* mkdirp(victim);
      yield* writeText(paths.join(victim, Reference.ENTRY_FILE), 'outside\n');

      const result = yield* runCli(['remove', '../victim', '--dir', root]);
      Vitest.expect(result.code).toBe(1);
      Vitest.expect(result.stderr).toContain(
        "refused: invalid name '../victim': must match ^[a-z0-9]+(-[a-z0-9]+)*$",
      );
      Vitest.expect(yield* readText(paths.join(victim, Reference.ENTRY_FILE))).toBe('outside\n');
    }).pipe(Effect.scoped, Effect.provide(nodeLive)),
  );

  Vitest.it.effect('refuses an explicitly empty --purpose like the slash surface', () =>
    Effect.gen(function* () {
      const root = yield* makeWorkspace;

      const result = yield* runCli([
        'add',
        'https://example.test/owner/alpha.git',
        '--purpose',
        '',
        '--dir',
        root,
      ]);

      Vitest.expect(result.code).toBe(1);
      Vitest.expect(result.stderr).toContain('refused: invalid purpose');
      Vitest.expect(result.stderr).toContain('must not be empty');

      yield* removeTree(root);
    }).pipe(Effect.provide(nodeLive)),
  );
});
