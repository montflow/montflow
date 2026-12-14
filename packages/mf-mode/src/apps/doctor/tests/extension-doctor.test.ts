import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, Path } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import { runDoctor } from '../index.js';

/**
 * The extension store belongs to the consumer repo: doctor never writes,
 * repairs, or deletes there, and git never ignores it. The shipped copies stay
 * doctor's, so an edit to one is drift even when an extension of the same name
 * exists.
 */

const PLAYBOOK_EXTENSIONS = ['.agents', '@montflow', 'playbooks', 'extensions'];

const PRINCIPLE_EXTENSIONS = ['.agents', '@montflow', 'principles', 'extensions'];

const freshRoot = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem;

  return yield* fs.makeTempDirectory({ prefix: 'mf-mode-extensions-doctor-' });
});

const put = Effect.fnUntraced(function* (root: string, parts: ReadonlyArray<string>, text: string) {
  const fs = yield* FileSystem;
  const path = yield* Path.Path;
  const file = path.join(root, ...parts);
  yield* fs.makeDirectory(path.dirname(file), { recursive: true });
  yield* fs.writeFileString(file, text);

  return file;
});

/** Every file under a directory with its bytes, sorted by path. */
const snapshot = Effect.fnUntraced(function* (dir: string) {
  const fs = yield* FileSystem;
  const path = yield* Path.Path;
  const files: Array<readonly [string, string]> = [];

  for (const entry of (yield* fs.readDirectory(dir, { recursive: true })).toSorted()) {
    const file = path.join(dir, entry);

    if ((yield* fs.stat(file)).type === 'File') {
      files.push([entry, yield* fs.readFileString(file)] as const);
    }
  }

  return files;
});

const cleanup = Effect.fnUntraced(function* (root: string) {
  const fs = yield* FileSystem;

  yield* fs.remove(root, { recursive: true, force: true });
});

Vitest.describe('extension store and doctor', () => {
  Vitest.it.effect('doctor never creates the extension store', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const root = yield* freshRoot();
      Vitest.expect((yield* runDoctor(root)).healthy).toBe(true);
      Vitest.expect(yield* fs.exists(path.join(root, ...PLAYBOOK_EXTENSIONS))).toBe(false);
      Vitest.expect(yield* fs.exists(path.join(root, ...PRINCIPLE_EXTENSIONS))).toBe(false);
      yield* cleanup(root);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('doctor and doctor --check never write, repair, or delete there', () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const root = yield* freshRoot();
      // Same names as shipped entries, a new name, a malformed file, and a stray file.
      yield* put(root, [...PLAYBOOK_EXTENSIONS, 'feature', 'PLAYBOOK.md'], 'mine\n');
      yield* put(root, [...PLAYBOOK_EXTENSIONS, 'mine', 'PLAYBOOK.md'], '# no frontmatter\n');
      yield* put(root, [...PRINCIPLE_EXTENSIONS, 'laziness-protocol', 'PRINCIPLE.md'], 'mine\n');
      yield* put(root, [...PRINCIPLE_EXTENSIONS, 'house-rule', 'notes.txt'], 'stray\n');
      const playbookDir = path.join(root, ...PLAYBOOK_EXTENSIONS);
      const principleDir = path.join(root, ...PRINCIPLE_EXTENSIONS);
      const beforePlaybooks = yield* snapshot(playbookDir);
      const beforePrinciples = yield* snapshot(principleDir);
      Vitest.expect((yield* runDoctor(root, { check: true })).healthy).toBe(false);
      Vitest.expect((yield* runDoctor(root)).healthy).toBe(true);
      Vitest.expect((yield* runDoctor(root, { check: true })).healthy).toBe(true);
      Vitest.expect(yield* snapshot(playbookDir)).toStrictEqual(beforePlaybooks);
      Vitest.expect(yield* snapshot(principleDir)).toStrictEqual(beforePrinciples);
      yield* cleanup(root);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect(
    'an edited shipped copy is drift even when an extension of its name exists',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        const root = yield* freshRoot();
        yield* runDoctor(root);

        const extension = yield* put(
          root,
          [...PLAYBOOK_EXTENSIONS, 'feature', 'PLAYBOOK.md'],
          '---\nname: feature\nextends: feature\n---\n\n- Ours.\n',
        );

        const shipped = path.join(
          root,
          '.agents',
          '@montflow',
          'playbooks',
          'feature',
          'PLAYBOOK.md',
        );

        const good = yield* fs.readFileString(shipped);
        yield* fs.writeFileString(shipped, `${good}\nhand edited\n`);
        const checked = yield* runDoctor(root, { check: true });
        Vitest.expect(checked.healthy).toBe(false);
        Vitest.expect(
          checked.payloads.find((entry) => entry.kind === 'playbook' && entry.name === 'feature')
            ?.status,
        ).toBe('stale');
        Vitest.expect((yield* runDoctor(root)).healthy).toBe(true);
        Vitest.expect(yield* fs.readFileString(shipped)).toBe(good);
        Vitest.expect(yield* fs.readFileString(extension)).toBe(
          '---\nname: feature\nextends: feature\n---\n\n- Ours.\n',
        );
        yield* cleanup(root);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('the generated .gitignore block never ignores the extension store', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
      const repo = path.resolve(import.meta.dirname, '../../../../../..');

      for (const file of [
        [...PLAYBOOK_EXTENSIONS, 'x', 'PLAYBOOK.md'],
        [...PRINCIPLE_EXTENSIONS, 'x', 'PRINCIPLE.md'],
      ]) {
        const relative = file.join('/');

        // `git check-ignore` exits 1 when no rule ignores the path.
        const status = yield* spawner.exitCode(
          ChildProcess.make('git', ['check-ignore', '-q', relative], { cwd: repo }),
        );

        Vitest.expect(status, relative).toBe(1);
      }

      const gitignore = yield* fs.readFileString(path.join(repo, '.gitignore'));
      const begin = gitignore.indexOf('# >>> artifact copies');
      const end = gitignore.indexOf('# <<< artifact copies');
      Vitest.expect(begin).toBeGreaterThan(-1);
      Vitest.expect(end).toBeGreaterThan(begin);
      const block = gitignore.slice(begin, end).split('\n');
      Vitest.expect(block.length).toBeGreaterThan(2);
      Vitest.expect(
        block.filter(
          (line) => line.includes('playbooks/extensions') || line.includes('principles/extensions'),
        ),
      ).toStrictEqual([]);
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
