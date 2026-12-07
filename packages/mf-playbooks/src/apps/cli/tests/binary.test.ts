import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import { Binary } from '../index.js';

/**
 * The real `mf-playbooks` binary, spawned: tests positional `<names>` shorthand,
 * `show <names>` with 1 and 3 comma-separated playbooks, body-only output +
 * required-context footer, `.agents/@montflow/playbooks/extensions/`, lazy
 * principles verification, DAG cycle detection, `kind` validation, and `version`.
 */

const TestLive = NodeServices.layer;

/** Spawn the binary with `args`; the spawned process inherits the runner's env plus the update-check opt-out. */
const run = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
    const path = yield* Path.Path;
    const main = path.resolve(import.meta.dirname, '..', 'main.ts');

    const command = ChildProcess.make('bun', ['run', main, ...args], {
      extendEnv: true,
      env: { MONTFLOW_NO_UPDATE_CHECK: '1' },
    });

    const handle = yield* spawner.spawn(command);

    const [stdout, stderr, status] = yield* Effect.all(
      [
        Stream.mkString(Stream.decodeText(handle.stdout)),
        Stream.mkString(Stream.decodeText(handle.stderr)),
        handle.exitCode,
      ],
      { concurrency: 'unbounded' },
    );

    return { status, stdout, stderr };
  }).pipe(Effect.scoped);

/** A fresh temp root, removed when the test's scope closes. */
const freshRoot = (prefix: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;

    return yield* fs.makeTempDirectoryScoped({ prefix });
  });

const put = (root: string, parts: ReadonlyArray<string>, file: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = path.join(root, ...parts);
    yield* fs.makeDirectory(dir, { recursive: true });
    yield* fs.writeFileString(path.join(dir, file), text);
  });

const EXPECTED_ALPHA = [
  '# Alpha',
  '',
  '1. Do alpha.',
  '',
  '---',
  'Make sure you have in context:',
  '- principles: p1, p2',
  '  Run: mf-principles p1,p2',
  '- skills: s1',
  '',
].join('\n');

const EXPECTED_BATCH = [
  EXPECTED_ALPHA,
  '# Beta',
  '',
  '1. Do beta.',
  '',
  '## Local additions',
  '',
  '- Local beta rule.',
  '',
  '# Gamma',
  '',
  '1. Do gamma.',
  '',
  '---',
  'Make sure you have in context:',
  '- playbooks: alpha, beta',
  '  Run: mf-playbooks alpha,beta',
  '',
].join('\n');

/** The three shipped playbooks plus a `beta` extension, written under `root`. */
const seed = (root: string) =>
  Effect.gen(function* () {
    yield* put(
      root,
      ['.agents', '@montflow', 'playbooks', 'alpha'],
      'PLAYBOOK.md',
      [
        '---',
        'name: alpha',
        'description: First playbook.',
        'kind: entry',
        'principles:',
        '  - p1',
        '  - p2',
        'skills:',
        '  - s1',
        '---',
        '',
        '# Alpha',
        '',
        '1. Do alpha.',
        '',
      ].join('\n'),
    );
    yield* put(
      root,
      ['.agents', '@montflow', 'playbooks', 'beta'],
      'PLAYBOOK.md',
      '---\nname: beta\ndescription: Second playbook.\nkind: primitive\n---\n\n# Beta\n\n1. Do beta.\n',
    );
    yield* put(
      root,
      ['.agents', '@montflow', 'playbooks', 'gamma'],
      'PLAYBOOK.md',
      '---\nname: gamma\ndescription: Third playbook.\nkind: execution\nplaybooks:\n  - alpha\n  - beta\n---\n\n# Gamma\n\n1. Do gamma.\n',
    );
    yield* put(
      root,
      ['.agents', '@montflow', 'playbooks', 'extensions', 'beta'],
      'PLAYBOOK.md',
      '---\nname: beta\nextends: beta\n---\n\n- Local beta rule.\n',
    );
  });

Vitest.describe('mf-playbooks binary', () => {
  Vitest.it.effect('lists shipped playbooks with extension source and extends', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot('mf-playbooks-list-');
      yield* seed(root);

      const list = yield* run(['list', '--dir', root]);
      Vitest.expect(list.status).toBe(0);
      Vitest.expect(list.stdout.trim()).toBe(
        [
          'alpha: First playbook.',
          'beta: Second playbook. source=extension extends=beta',
          'gamma: Third playbook.',
        ].join('\n'),
      );
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect('positional single shorthand strips frontmatter and prints the footer', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot('mf-playbooks-single-');
      yield* seed(root);

      // positional single shorthand: mf-playbooks alpha --dir <root>
      const single = yield* run(['alpha', '--dir', root]);
      Vitest.expect(single.status).toBe(0);
      Vitest.expect(single.stdout).toBe(EXPECTED_ALPHA);
      // Must strip YAML frontmatter and not emit `source=`.
      Vitest.expect(single.stdout).not.toContain('name: alpha');
      Vitest.expect(single.stdout).not.toContain('source=');
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect('3-playbook batch matches between positional shorthand and explicit show', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot('mf-playbooks-batch-');
      yield* seed(root);

      // positional 3-playbook batch: mf-playbooks alpha,beta,gamma --dir <root>
      const posBatch = yield* run(['alpha,beta,gamma', '--dir', root]);
      Vitest.expect(posBatch.status).toBe(0);
      Vitest.expect(posBatch.stdout).toBe(EXPECTED_BATCH);

      // explicit `show` 3-playbook batch matches positional shorthand byte for byte
      const showBatch = yield* run(['show', 'alpha,beta,gamma', '--dir', root]);
      Vitest.expect(showBatch.status).toBe(0);
      Vitest.expect(showBatch.stdout).toBe(EXPECTED_BATCH);
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect('unknown playbook names fail with exit 1', () =>
    Effect.gen(function* () {
      const root = yield* freshRoot('mf-playbooks-unknown-');
      yield* seed(root);

      Vitest.expect((yield* run(['nope', '--dir', root])).status).toBe(1);
      Vitest.expect((yield* run(['show', 'alpha,nope', '--dir', root])).status).toBe(1);
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect('version reports the package version', () =>
    Effect.gen(function* () {
      const version = yield* run(['version']);
      Vitest.expect(version.status).toBe(0);
      Vitest.expect(version.stdout).toContain(Binary.PACKAGE_IDENTITY.version);
    }).pipe(Effect.provide(TestLive)),
  );

  Vitest.it.effect(
    'verify handles lazy principles warning, strict principles error, kind, and cycles',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const root = yield* freshRoot('mf-playbooks-verify-bin-');
        yield* put(root, ['.agents', 'skills', 's1'], 'SKILL.md', 'x');
        yield* put(
          root,
          ['.agents', '@montflow', 'playbooks', 'alpha'],
          'PLAYBOOK.md',
          '---\nname: alpha\ndescription: Alpha.\nkind: entry\nskills:\n  - s1\nprinciples:\n  - p1\n---\n\n# Alpha\n\n1. Step.\n',
        );
        // Extensions dir exists inside playbooks store; must be skipped when scanning shipped playbooks.
        yield* put(
          root,
          ['.agents', '@montflow', 'playbooks', 'extensions', 'local'],
          'PLAYBOOK.md',
          '---\nname: local\ndescription: Local.\nkind: primitive\n---\n\n# Local\n\n1. Step.\n',
        );

        // Principles not installed -> warning only, exit code 0!
        const lazyVerify = yield* run(['verify', '--all', '--dir', root]);
        Vitest.expect(lazyVerify.status).toBe(0);
        Vitest.expect(lazyVerify.stdout).toContain('warn alpha [principles]');
        Vitest.expect(lazyVerify.stdout).toContain('summary entries=2 issues=0 warnings=1');

        // Once principles store exists, missing principle fails with exit code 1.
        yield* fs.makeDirectory(path.join(root, '.agents', '@montflow', 'principles'), {
          recursive: true,
        });
        const strictVerify = yield* run(['verify', '--all', '--dir', root]);
        Vitest.expect(strictVerify.status).toBe(1);
        Vitest.expect(strictVerify.stdout).toContain("error alpha [principles] Principle 'p1'");

        // Install the principle -> passes cleanly.
        yield* put(root, ['.agents', '@montflow', 'principles', 'p1'], 'PRINCIPLE.md', 'x');
        Vitest.expect((yield* run(['verify', '--all', '--dir', root])).status).toBe(0);

        // Add a cycle -> fails with exit code 1.
        yield* put(
          root,
          ['.agents', '@montflow', 'playbooks', 'cyc'],
          'PLAYBOOK.md',
          '---\nname: cyc\ndescription: Cyc.\nplaybooks:\n  - cyc\n---\n\n# Cyc\n\n1. Step.\n',
        );
        const cycVerify = yield* run(['verify', 'cyc', '--dir', root]);
        Vitest.expect(cycVerify.status).toBe(1);
        Vitest.expect(cycVerify.stdout).toContain('Circular playbook reference: cyc -> cyc.');

        // Invalid kind -> fails with exit code 1.
        yield* put(
          root,
          ['.agents', '@montflow', 'playbooks', 'bad-kind'],
          'PLAYBOOK.md',
          '---\nname: bad-kind\ndescription: Bad kind.\nkind: bogus\n---\n\n# Bad\n\n1. Step.\n',
        );
        const kindVerify = yield* run(['verify', 'bad-kind', '--dir', root]);
        Vitest.expect(kindVerify.status).toBe(1);
        Vitest.expect(kindVerify.stdout).toContain('error bad-kind [kind]');
      }).pipe(Effect.provide(TestLive)),
  );
});
