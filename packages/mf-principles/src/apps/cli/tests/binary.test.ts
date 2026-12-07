import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Path, Stream } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { ChildProcess } from 'effect/process';
import { Binary } from '../index.js';

/**
 * The real `mf-principles` binary, spawned: verifies positional shorthand
 * (`mf-principles a,b`), explicit `show`, `list`, `verify`, `version`,
 * body-only stripping, and `.agents/@montflow/principles/extensions/`.
 */

/** Spawn the real binary with the update check opted out and collect its output. */
const run = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const path = yield* Path.Path;
    const main = yield* path.fromFileUrl(new URL('../main.ts', import.meta.url));

    const handle = yield* ChildProcess.make('bun', ['run', main, ...args], {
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

Vitest.describe('mf-principles binary', () => {
  Vitest.it.effect('lists shipped and extension principles with their source', () =>
    withRoot('mf-principles-list-', (root) =>
      Effect.gen(function* () {
        yield* seed(root);

        const list = yield* run(['list', '--dir', root]);
        Vitest.expect(list.status).toBe(0);
        Vitest.expect(list.stdout.trim()).toBe(
          [
            'alpha: Apply when alpha. Do it. source=extension extends=alpha',
            'beta: Apply when beta. Do it. source=extension replaces=beta',
            'gamma: Apply when gamma. Do it. source=extension',
          ].join('\n'),
        );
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

  Vitest.it.effect('unknown slug fails with exit 1', () =>
    withRoot('mf-principles-unknown-', (root) =>
      Effect.gen(function* () {
        yield* seed(root);

        const unknown = yield* run(['alpha,nope', '--dir', root]);
        Vitest.expect(unknown.status).toBe(1);
        Vitest.expect(unknown.stdout).toContain("Unknown principle 'nope'");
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
        Vitest.expect(verify.stdout.trim()).toBe('summary entries=5 issues=0 warnings=0');
      }),
    ),
  );

  Vitest.it.effect('verify fails once a shipped principle is corrupted', () =>
    withRoot('mf-principles-corrupt-', (root) =>
      Effect.gen(function* () {
        yield* seed(root);

        // Corrupting a shipped principle fails verify.
        yield* writeShipped(root, 'alpha', '# no frontmatter\n');
        Vitest.expect((yield* run(['verify', 'alpha', '--dir', root])).status).toBe(1);
        Vitest.expect((yield* run(['verify', 'alpha', '--all', '--dir', root])).status).toBe(1);
      }),
    ),
  );

  Vitest.it.effect('version reports the package name and version', () =>
    Effect.gen(function* () {
      // Version command reports package name and version.
      const version = yield* run(['version']);
      Vitest.expect(version.status).toBe(0);
      Vitest.expect(version.stdout).toContain('@montflow/principles');
      Vitest.expect(version.stdout).toContain(Binary.PACKAGE_IDENTITY.version);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
