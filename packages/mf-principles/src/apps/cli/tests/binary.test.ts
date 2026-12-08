import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Path, Stream } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { ChildProcess } from 'effect/process';

/**
 * The real `mf principles` command, spawned through the root `apps/cli` binary: verifies positional
 * shorthand (`mf principles a,b`), explicit `show`, `list`, `verify`, body-only stripping, and
 * `.agents/@montflow/principles/extensions/`.
 */

/** Spawn `mf principles <args>` with the update check opted out and collect its output. */
const run = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const main = path.resolve(import.meta.dirname, '../../../../../../apps/cli/src/main.ts');

    const handle = yield* ChildProcess.make('bun', ['run', main, 'principles', ...args], {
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

const put = Effect.fnUntraced(function* (root: string, parts: ReadonlyArray<string>, text: string) {
  const fs = yield* FileSystem;
  const path = yield* Path.Path;
  const dir = path.join(root, ...parts);
  yield* fs.makeDirectory(dir, { recursive: true });
  yield* fs.writeFileString(path.join(dir, 'PRINCIPLE.md'), text);
});

const writeShipped = (root: string, name: string, text: string) =>
  put(root, ['.agents', '@montflow', 'principles', name], text);

const writeExtension = (root: string, name: string, text: string) =>
  put(root, ['.agents', '@montflow', 'principles', 'extensions', name], text);

const GOOD = (name: string): string =>
  `---\nname: ${name}\ndescription: "Apply when ${name}. Do it."\n---\n\n# ${name}\n\nBody for ${name}.\n`;

/** Runs `use` against a fresh temp root that is removed when the effect ends. */
const withRoot = <A, E, R>(prefix: string, use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const root = yield* fs.makeTempDirectoryScoped({ prefix });

    return yield* use(root);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

/** Shipped `alpha`/`beta` plus extensions for `alpha`, `beta`, and `gamma`. */
const seed = Effect.fnUntraced(function* (root: string) {
  yield* writeShipped(root, 'alpha', GOOD('alpha'));
  yield* writeShipped(root, 'beta', GOOD('beta'));
  yield* writeExtension(root, 'alpha', '---\nname: alpha\nextends: alpha\n---\n\n- Local rule.\n');
  yield* writeExtension(root, 'beta', GOOD('beta').replace('Body for beta.', 'Overridden beta.'));
  yield* writeExtension(root, 'gamma', GOOD('gamma'));
});

Vitest.describe('mf principles through the CLI', () => {
  Vitest.it.effect('lists shipped and extension principles with their source', () =>
    withRoot('mf-principles-list-', (root) =>
      Effect.gen(function* () {
        yield* seed(root);

        const list = yield* run(['list', '--dir', root]);
        Vitest.expect(list.status).toBe(0);
        Vitest.expect(list.stdout.trim()).toBe(
          [
            'name=alpha source=extension mode=extends extends=alpha description="Apply when alpha. Do it."',
            'name=beta source=extension mode=replaces extends="" description="Apply when beta. Do it."',
            'name=gamma source=extension mode=adds extends="" description="Apply when gamma. Do it."',
          ].join('\n'),
        );
      }),
    ),
  );

  Vitest.it.effect(
    'list filters by --source and --name, and --count counts the filtered rows',
    () =>
      withRoot('mf-principles-filter-', (root) =>
        Effect.gen(function* () {
          yield* seed(root);

          const extension = yield* run(['list', '--source', 'extension', '--dir', root]);
          Vitest.expect(extension.status).toBe(0);
          Vitest.expect(
            extension.stdout
              .trim()
              .split('\n')
              .map((line) => line.split(' ')[0]),
          ).toStrictEqual(['name=alpha', 'name=beta', 'name=gamma']);

          const glob = yield* run(['list', '--name', '?eta', '--dir', root]);
          Vitest.expect(glob.stdout.trim().split('\n')).toStrictEqual([
            'name=beta source=extension mode=replaces extends="" description="Apply when beta. Do it."',
          ]);

          const count = yield* run([
            'list',
            '--source',
            'extension',
            '--name',
            'a*',
            '--count',
            '--dir',
            root,
          ]);

          Vitest.expect(count.stdout).toBe('1\n');

          const bad = yield* run(['list', '--source', 'nope', '--dir', root]);
          Vitest.expect(bad.status).toBe(2);
          Vitest.expect(bad.stderr).toContain('fix: --source shipped|extension');
        }),
      ),
  );

  Vitest.it.effect('list --names-only prints one name per line and refuses --fields', () =>
    withRoot('mf-principles-names-', (root) =>
      Effect.gen(function* () {
        yield* seed(root);

        const names = yield* run(['list', '--names-only', '--dir', root]);
        Vitest.expect(names.status).toBe(0);
        Vitest.expect(names.stdout).toBe('name=alpha\nname=beta\nname=gamma\n');

        const both = yield* run(['list', '--names-only', '--fields', 'name', '--dir', root]);
        Vitest.expect(both.status).toBe(2);
        Vitest.expect(both.stderr).toContain('fix: drop one of --names-only or --fields');
      }),
    ),
  );

  Vitest.it.effect('show and positional shorthand strip frontmatter for a single principle', () =>
    withRoot('mf-principles-single-', (root) =>
      Effect.gen(function* () {
        yield* seed(root);

        // Single show & positional shorthand strip YAML frontmatter cleanly.
        const showOne = yield* run(['show', 'gamma', '--dir', root]);
        Vitest.expect(showOne.status).toBe(0);
        Vitest.expect(showOne.stdout).toBe('# gamma\n\nBody for gamma.\n');
        Vitest.expect(showOne.stdout).not.toContain('---');

        const shortOne = yield* run(['gamma', '--dir', root]);
        Vitest.expect(shortOne.status).toBe(0);
        Vitest.expect(shortOne.stdout).toBe(showOne.stdout);
      }),
    ),
  );

  Vitest.it.effect('batch show and shorthand match with whitespace and duplicates deduped', () =>
    withRoot('mf-principles-batch-', (root) =>
      Effect.gen(function* () {
        yield* seed(root);

        const expectedBatch = [
          '<!-- principle: alpha (source=extension extends=alpha) -->',
          '# alpha',
          '',
          'Body for alpha.',
          '',
          '## Local additions',
          '',
          '- Local rule.',
          '',
          '---',
          '',
          '<!-- principle: beta (source=extension replaces=beta) -->',
          '# beta',
          '',
          'Overridden beta.',
          '',
        ].join('\n');

        // Batch show & positional shorthand with whitespace + duplicate deduping.
        const showBatch = yield* run(['show', 'alpha, beta, alpha', '--dir', root]);
        Vitest.expect(showBatch.status).toBe(0);
        Vitest.expect(showBatch.stdout).toBe(expectedBatch);

        const shortBatch = yield* run(['alpha,beta', '--dir', root]);
        Vitest.expect(shortBatch.status).toBe(0);
        Vitest.expect(shortBatch.stdout).toBe(expectedBatch);
      }),
    ),
  );

  Vitest.it.effect('show --section prints one heading section, and refuses bad targets', () =>
    withRoot('mf-principles-section-', (root) =>
      Effect.gen(function* () {
        yield* seed(root);
        yield* writeShipped(
          root,
          'rich',
          '---\nname: rich\ndescription: "Apply when rich."\n---\n\n# rich\n\nIntro.\n\n## Rules\n\n- One.\n\n## Other\n\nX.\n',
        );

        const section = yield* run(['show', 'rich', '--section', 'rules', '--dir', root]);
        Vitest.expect(section.status).toBe(0);
        Vitest.expect(section.stdout).toBe('## Rules\n\n- One.\n');

        const missing = yield* run(['show', 'rich', '--section', 'Nope', '--dir', root]);
        Vitest.expect(missing.status).toBe(1);
        Vitest.expect(missing.stderr).toContain('no section "Nope" in rich');
        Vitest.expect(missing.stderr).toContain('fix: mf principles show rich');

        const many = yield* run(['show', 'alpha,beta', '--section', 'Rules', '--dir', root]);
        Vitest.expect(many.status).toBe(2);
        Vitest.expect(many.stderr).toContain('fix: ');
      }),
    ),
  );

  Vitest.it.effect('unknown slug fails with exit 1', () =>
    withRoot('mf-principles-unknown-', (root) =>
      Effect.gen(function* () {
        yield* seed(root);

        const unknown = yield* run(['alpha,nope', '--dir', root]);
        Vitest.expect(unknown.status).toBe(1);
        Vitest.expect(unknown.stderr).toContain("Unknown principle 'nope'");
      }),
    ),
  );

  Vitest.it.effect('verify ignores reserved extensions and passes clean', () =>
    withRoot('mf-principles-verify-', (root) =>
      Effect.gen(function* () {
        yield* seed(root);

        // Verify ignores reserved `extensions/` in shipped store and passes clean.
        const verify = yield* run(['verify', '--all', '--dir', root]);
        Vitest.expect(verify.status).toBe(0);
        Vitest.expect(verify.stdout.trim()).toBe('');
      }),
    ),
  );

  Vitest.it.effect('verify fails once a shipped principle is corrupted', () =>
    withRoot('mf-principles-corrupt-', (root) =>
      Effect.gen(function* () {
        yield* seed(root);

        // Corrupting a shipped principle fails verify.
        yield* writeShipped(root, 'alpha', '# no frontmatter\n');
        const one = yield* run(['verify', 'alpha', '--dir', root]);
        Vitest.expect(one.status).toBe(1);
        Vitest.expect(one.stdout).toContain('level=error name=alpha field=');
        Vitest.expect((yield* run(['verify', '--all', '--dir', root])).status).toBe(1);
        // A name together with --all is a usage error (the conformance suite pins exit 2 at the command level).
        const both = yield* run(['verify', 'alpha', '--all', '--dir', root]);
        Vitest.expect(both.status).not.toBe(0);
        Vitest.expect(both.stderr).toContain('not both');
      }),
    ),
  );
});
