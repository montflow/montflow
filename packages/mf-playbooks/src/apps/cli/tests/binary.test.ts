import { spawnSync } from 'node:child_process';
import * as Fs from 'node:fs';
import * as Os from 'node:os';
import * as NodePath from 'node:path';
import * as Vitest from '@effect/vitest';
import { Effect } from 'effect';
import { Binary } from '../index.js';

/**
 * The real `mf-playbooks` binary, spawned: tests positional `<names>` shorthand,
 * `show <names>` with 1 and 3 comma-separated playbooks, body-only output +
 * required-context footer, `.agents/@montflow/playbooks/extensions/`, lazy
 * principles verification, DAG cycle detection, `kind` validation, and `version`.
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

const put = (root: string, parts: ReadonlyArray<string>, file: string, text: string): void => {
  const dir = NodePath.join(root, ...parts);
  Fs.mkdirSync(dir, { recursive: true });
  Fs.writeFileSync(NodePath.join(dir, file), text);
};

/** Run `use` against a fresh temp root that is removed when the effect ends. */
const withRoot = (prefix: string, use: (root: string) => void) =>
  Effect.acquireUseRelease(
    Effect.sync(() => Fs.mkdtempSync(NodePath.join(Os.tmpdir(), prefix))),
    (root) => Effect.sync(() => use(root)),
    (root) => Effect.sync(() => Fs.rmSync(root, { recursive: true, force: true })),
  );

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
const seed = (root: string): void => {
  put(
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
  put(
    root,
    ['.agents', '@montflow', 'playbooks', 'beta'],
    'PLAYBOOK.md',
    '---\nname: beta\ndescription: Second playbook.\nkind: primitive\n---\n\n# Beta\n\n1. Do beta.\n',
  );
  put(
    root,
    ['.agents', '@montflow', 'playbooks', 'gamma'],
    'PLAYBOOK.md',
    '---\nname: gamma\ndescription: Third playbook.\nkind: execution\nplaybooks:\n  - alpha\n  - beta\n---\n\n# Gamma\n\n1. Do gamma.\n',
  );
  put(
    root,
    ['.agents', '@montflow', 'playbooks', 'extensions', 'beta'],
    'PLAYBOOK.md',
    '---\nname: beta\nextends: beta\n---\n\n- Local beta rule.\n',
  );
};

Vitest.describe('mf-playbooks binary', () => {
  Vitest.it.effect('lists shipped playbooks with extension source and extends', () =>
    withRoot('mf-playbooks-list-', (root) => {
      seed(root);

      const list = run(['list', '--dir', root]);
      Vitest.expect(list.status).toBe(0);
      Vitest.expect(list.stdout.trim()).toBe(
        [
          'alpha: First playbook.',
          'beta: Second playbook. source=extension extends=beta',
          'gamma: Third playbook.',
        ].join('\n'),
      );
    }),
  );

  Vitest.it.effect('positional single shorthand strips frontmatter and prints the footer', () =>
    withRoot('mf-playbooks-single-', (root) => {
      seed(root);

      // positional single shorthand: mf-playbooks alpha --dir <root>
      const single = run(['alpha', '--dir', root]);
      Vitest.expect(single.status).toBe(0);
      Vitest.expect(single.stdout).toBe(EXPECTED_ALPHA);
      // Must strip YAML frontmatter and not emit `source=`.
      Vitest.expect(single.stdout).not.toContain('name: alpha');
      Vitest.expect(single.stdout).not.toContain('source=');
    }),
  );

  Vitest.it.effect('3-playbook batch matches between positional shorthand and explicit show', () =>
    withRoot('mf-playbooks-batch-', (root) => {
      seed(root);

      // positional 3-playbook batch: mf-playbooks alpha,beta,gamma --dir <root>
      const posBatch = run(['alpha,beta,gamma', '--dir', root]);
      Vitest.expect(posBatch.status).toBe(0);
      Vitest.expect(posBatch.stdout).toBe(EXPECTED_BATCH);

      // explicit `show` 3-playbook batch matches positional shorthand byte for byte
      const showBatch = run(['show', 'alpha,beta,gamma', '--dir', root]);
      Vitest.expect(showBatch.status).toBe(0);
      Vitest.expect(showBatch.stdout).toBe(EXPECTED_BATCH);
    }),
  );

  Vitest.it.effect('unknown playbook names fail with exit 1', () =>
    withRoot('mf-playbooks-unknown-', (root) => {
      seed(root);

      Vitest.expect(run(['nope', '--dir', root]).status).toBe(1);
      Vitest.expect(run(['show', 'alpha,nope', '--dir', root]).status).toBe(1);
    }),
  );

  Vitest.it('version reports the package version', () => {
    const version = run(['version']);
    Vitest.expect(version.status).toBe(0);
    Vitest.expect(version.stdout).toContain(Binary.PACKAGE_IDENTITY.version);
  });

  Vitest.it.effect(
    'verify handles lazy principles warning, strict principles error, kind, and cycles',
    () =>
      withRoot('mf-playbooks-verify-bin-', (root) => {
        put(root, ['.agents', 'skills', 's1'], 'SKILL.md', 'x');
        put(
          root,
          ['.agents', '@montflow', 'playbooks', 'alpha'],
          'PLAYBOOK.md',
          '---\nname: alpha\ndescription: Alpha.\nkind: entry\nskills:\n  - s1\nprinciples:\n  - p1\n---\n\n# Alpha\n\n1. Step.\n',
        );
        // Extensions dir exists inside playbooks store; must be skipped when scanning shipped playbooks.
        put(
          root,
          ['.agents', '@montflow', 'playbooks', 'extensions', 'local'],
          'PLAYBOOK.md',
          '---\nname: local\ndescription: Local.\nkind: primitive\n---\n\n# Local\n\n1. Step.\n',
        );

        // Principles not installed -> warning only, exit code 0!
        const lazyVerify = run(['verify', '--all', '--dir', root]);
        Vitest.expect(lazyVerify.status).toBe(0);
        Vitest.expect(lazyVerify.stdout).toContain('warn alpha [principles]');
        Vitest.expect(lazyVerify.stdout).toContain('summary entries=2 issues=0 warnings=1');

        // Once principles store exists, missing principle fails with exit code 1.
        Fs.mkdirSync(NodePath.join(root, '.agents', '@montflow', 'principles'), {
          recursive: true,
        });
        const strictVerify = run(['verify', '--all', '--dir', root]);
        Vitest.expect(strictVerify.status).toBe(1);
        Vitest.expect(strictVerify.stdout).toContain("error alpha [principles] Principle 'p1'");

        // Install the principle -> passes cleanly.
        put(root, ['.agents', '@montflow', 'principles', 'p1'], 'PRINCIPLE.md', 'x');
        Vitest.expect(run(['verify', '--all', '--dir', root]).status).toBe(0);

        // Add a cycle -> fails with exit code 1.
        put(
          root,
          ['.agents', '@montflow', 'playbooks', 'cyc'],
          'PLAYBOOK.md',
          '---\nname: cyc\ndescription: Cyc.\nplaybooks:\n  - cyc\n---\n\n# Cyc\n\n1. Step.\n',
        );
        const cycVerify = run(['verify', 'cyc', '--dir', root]);
        Vitest.expect(cycVerify.status).toBe(1);
        Vitest.expect(cycVerify.stdout).toContain('Circular playbook reference: cyc -> cyc.');

        // Invalid kind -> fails with exit code 1.
        put(
          root,
          ['.agents', '@montflow', 'playbooks', 'bad-kind'],
          'PLAYBOOK.md',
          '---\nname: bad-kind\ndescription: Bad kind.\nkind: bogus\n---\n\n# Bad\n\n1. Step.\n',
        );
        const kindVerify = run(['verify', 'bad-kind', '--dir', root]);
        Vitest.expect(kindVerify.status).toBe(1);
        Vitest.expect(kindVerify.stdout).toContain('error bad-kind [kind]');
      }),
  );
});
