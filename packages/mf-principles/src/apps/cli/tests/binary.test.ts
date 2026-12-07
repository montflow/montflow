import { spawnSync } from 'node:child_process';
import * as Fs from 'node:fs';
import * as Os from 'node:os';
import * as NodePath from 'node:path';
import * as Vitest from '@effect/vitest';
import { Effect } from 'effect';
import { Binary } from '../index.js';

/**
 * The real `mf-principles` binary, spawned: verifies positional shorthand
 * (`mf-principles a,b`), explicit `show`, `list`, `verify`, `version`,
 * body-only stripping, and `.agents/@montflow/principles/extensions/`.
 */

const MAIN = NodePath.resolve(import.meta.dirname, '..', 'main.ts');

const run = (args: ReadonlyArray<string>) => {
  const result = spawnSync('bun', ['run', MAIN, ...args], {
    encoding: 'utf8',
    // oxlint-disable-next-line montflow/no-process-env -- the spawned binary needs the runner's PATH; only the update-check opt-out is added.
    env: { ...process.env, MONTFLOW_NO_UPDATE_CHECK: '1' },
  });

  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
};

const put = (root: string, parts: ReadonlyArray<string>, text: string): void => {
  const dir = NodePath.join(root, ...parts);
  Fs.mkdirSync(dir, { recursive: true });
  Fs.writeFileSync(NodePath.join(dir, 'PRINCIPLE.md'), text);
};

const writeShipped = (root: string, name: string, text: string): void =>
  put(root, ['.agents', '@montflow', 'principles', name], text);

const writeExtension = (root: string, name: string, text: string): void =>
  put(root, ['.agents', '@montflow', 'principles', 'extensions', name], text);

const GOOD = (name: string): string =>
  `---\nname: ${name}\ndescription: "Apply when ${name}. Do it."\n---\n\n# ${name}\n\nBody for ${name}.\n`;

/** Runs `use` against a fresh temp root that is removed when the effect ends. */
const withRoot = (prefix: string, use: (root: string) => void) =>
  Effect.acquireUseRelease(
    Effect.sync(() => Fs.mkdtempSync(NodePath.join(Os.tmpdir(), prefix))),
    (root) => Effect.sync(() => use(root)),
    (root) => Effect.sync(() => Fs.rmSync(root, { recursive: true, force: true })),
  );

/** Shipped `alpha`/`beta` plus extensions for `alpha`, `beta`, and `gamma`. */
const seed = (root: string): void => {
  writeShipped(root, 'alpha', GOOD('alpha'));
  writeShipped(root, 'beta', GOOD('beta'));
  writeExtension(root, 'alpha', '---\nname: alpha\nextends: alpha\n---\n\n- Local rule.\n');
  writeExtension(root, 'beta', GOOD('beta').replace('Body for beta.', 'Overridden beta.'));
  writeExtension(root, 'gamma', GOOD('gamma'));
};

Vitest.describe('mf-principles binary', () => {
  Vitest.it.effect('lists shipped and extension principles with their source', () =>
    withRoot('mf-principles-list-', (root) => {
      seed(root);

      const list = run(['list', '--dir', root]);
      Vitest.expect(list.status).toBe(0);
      Vitest.expect(list.stdout.trim()).toBe(
        [
          'alpha: Apply when alpha. Do it. source=extension extends=alpha',
          'beta: Apply when beta. Do it. source=extension replaces=beta',
          'gamma: Apply when gamma. Do it. source=extension',
        ].join('\n'),
      );
    }),
  );

  Vitest.it.effect('show and positional shorthand strip frontmatter for a single principle', () =>
    withRoot('mf-principles-single-', (root) => {
      seed(root);

      // Single show & positional shorthand strip YAML frontmatter cleanly.
      const showOne = run(['show', 'gamma', '--dir', root]);
      Vitest.expect(showOne.status).toBe(0);
      Vitest.expect(showOne.stdout).toBe('# gamma\n\nBody for gamma.\n');
      Vitest.expect(showOne.stdout).not.toContain('---');

      const shortOne = run(['gamma', '--dir', root]);
      Vitest.expect(shortOne.status).toBe(0);
      Vitest.expect(shortOne.stdout).toBe(showOne.stdout);
    }),
  );

  Vitest.it.effect('batch show and shorthand match with whitespace and duplicates deduped', () =>
    withRoot('mf-principles-batch-', (root) => {
      seed(root);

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
      const showBatch = run(['show', 'alpha, beta, alpha', '--dir', root]);
      Vitest.expect(showBatch.status).toBe(0);
      Vitest.expect(showBatch.stdout).toBe(expectedBatch);

      const shortBatch = run(['alpha,beta', '--dir', root]);
      Vitest.expect(shortBatch.status).toBe(0);
      Vitest.expect(shortBatch.stdout).toBe(expectedBatch);
    }),
  );

  Vitest.it.effect('unknown slug fails with exit 1', () =>
    withRoot('mf-principles-unknown-', (root) => {
      seed(root);

      const unknown = run(['alpha,nope', '--dir', root]);
      Vitest.expect(unknown.status).toBe(1);
      Vitest.expect(unknown.stdout).toContain("Unknown principle 'nope'");
    }),
  );

  Vitest.it.effect('verify ignores reserved extensions and passes clean', () =>
    withRoot('mf-principles-verify-', (root) => {
      seed(root);

      // Verify ignores reserved `extensions/` in shipped store and passes clean.
      const verify = run(['verify', '--all', '--dir', root]);
      Vitest.expect(verify.status).toBe(0);
      Vitest.expect(verify.stdout.trim()).toBe('summary entries=5 issues=0 warnings=0');
    }),
  );

  Vitest.it.effect('verify fails once a shipped principle is corrupted', () =>
    withRoot('mf-principles-corrupt-', (root) => {
      seed(root);

      // Corrupting a shipped principle fails verify.
      writeShipped(root, 'alpha', '# no frontmatter\n');
      Vitest.expect(run(['verify', 'alpha', '--dir', root]).status).toBe(1);
      Vitest.expect(run(['verify', 'alpha', '--all', '--dir', root]).status).toBe(1);
    }),
  );

  Vitest.it('version reports the package name and version', () => {
    // Version command reports package name and version.
    const version = run(['version']);
    Vitest.expect(version.status).toBe(0);
    Vitest.expect(version.stdout).toContain('@montflow/principles');
    Vitest.expect(version.stdout).toContain(Binary.PACKAGE_IDENTITY.version);
  });
});
