import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem, Path, Schema, Stream } from 'effect';
import { ChildProcess } from 'effect/process';
import { checkRetired } from '../artifacts/retired.ts';
import { hashArtifact } from '../config/index.js';

const TestLive = NodeServices.layer;

const REPO_ROOT = `${import.meta.dirname}/../../../..`;

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const Tombstone = Schema.Struct({
  kind: Schema.String,
  name: Schema.String,
  since: Schema.String,
  hash: Schema.String,
});

const decodeTombstone = Schema.decodeUnknownSync(Schema.fromJsonString(Tombstone));

type Tombstone = typeof Tombstone.Type;

const OLD = {
  kind: 'skill',
  name: 'mf-demo-old',
  source: 'skills/mf-demo-old',
  target: '.agents/skills/mf-demo-old',
};

const KEEP = {
  kind: 'prompt',
  name: 'mf-demo-keep',
  source: 'prompts/mf-demo-keep.json',
  target: '.agents/@montflow/prompts/mf-demo-keep.json',
};

/** An identity for tags, and no signing or hooks from the machine's global config. */
const GIT_CONFIG: ReadonlyArray<readonly [string, string]> = [
  ['user.name', 'Test'],
  ['user.email', 'test@example.com'],
  ['commit.gpgsign', 'false'],
  ['tag.gpgsign', 'false'],
  ['core.hooksPath', '.no-hooks'],
];

/** Run git in `cwd`, failing on a non-zero exit. */
const git = (cwd: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const child = yield* ChildProcess.make('git', [...args], { cwd, stdin: 'ignore' });

    const [stderr, code] = yield* Effect.all(
      [Stream.mkString(Stream.decodeText(child.stderr)), child.exitCode],
      { concurrency: 'unbounded' },
    );

    if (code !== 0) return yield* Effect.die(new Error(`git ${args.join(' ')}: ${stderr}`));
  }).pipe(Effect.scoped);

const write = (root: string, file: string, text: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const location = path.join(root, file);
    yield* fs.makeDirectory(path.dirname(location), { recursive: true });
    yield* fs.writeFileString(location, text);
  });

const setManifest = (
  root: string,
  artifacts: ReadonlyArray<typeof OLD>,
  retired: ReadonlyArray<Tombstone> = [],
  pkg = 'mf-demo',
) =>
  write(
    root,
    `packages/${pkg}/artifacts.json`,
    toJson({ schema: 2, package: `@fixture/${pkg.slice(3)}`, artifacts, retired }),
  );

/** Commit everything and tag it as a release of `@fixture/demo`. */
const release = (root: string, version: string) =>
  Effect.gen(function* () {
    yield* git(root, ['add', '-A']);
    yield* git(root, ['commit', '-q', '--allow-empty', '-m', version]);
    yield* git(root, ['tag', '-a', `@fixture/demo@${version}`, '-m', version]);
  });

/** A repo whose `@fixture/demo` ships a skill tree and a prompt file, committed but untagged. */
const fixture = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-retired-' });
  yield* git(root, ['init', '-q']);

  for (const [name, value] of GIT_CONFIG) yield* git(root, ['config', name, value]);

  yield* write(root, 'packages/mf-demo/package.json', toJson({ name: '@fixture/demo' }));
  yield* write(root, 'packages/mf-demo/skills/mf-demo-old/SKILL.md', '# old\n');
  yield* write(root, 'packages/mf-demo/skills/mf-demo-old/references/notes.md', 'notes\n');
  yield* write(root, 'packages/mf-demo/prompts/mf-demo-keep.json', '{"name":"keep"}\n');
  yield* setManifest(root, [OLD, KEEP]);
  yield* git(root, ['add', '-A']);
  yield* git(root, ['commit', '-q', '-m', 'fixture']);

  return root;
});

/** The fixture released as 1.0.0. */
const released = fixture.pipe(Effect.tap((root) => release(root, '1.0.0')));

/** The tombstone a failed check printed on the last line of its only finding. */
const printedTombstone = (findings: ReadonlyArray<string>): Tombstone => {
  Vitest.expect(findings).toHaveLength(1);

  return decodeTombstone(findings[0]?.split('\n').at(-1)?.trim() ?? '');
};

Vitest.describe('checkRetired', () => {
  Vitest.it.effect('prints the tombstone for a dropped artifact, and passes once it is added', () =>
    Effect.gen(function* () {
      const root = yield* released;
      yield* setManifest(root, [KEEP]);
      const tombstone = printedTombstone((yield* checkRetired(root)).findings);

      Vitest.expect(tombstone).toStrictEqual({
        kind: 'skill',
        name: 'mf-demo-old',
        since: '1.0.1',
        hash: yield* hashArtifact(root, 'packages/mf-demo/skills/mf-demo-old', 'tree'),
      });

      yield* setManifest(root, [KEEP], [tombstone]);

      Vitest.expect(yield* checkRetired(root)).toStrictEqual({
        compared: 1,
        notes: [],
        findings: [],
      });
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('fails when a released tombstone changes or disappears', () =>
    Effect.gen(function* () {
      const root = yield* released;
      yield* setManifest(root, [KEEP]);
      const tombstone = printedTombstone((yield* checkRetired(root)).findings);
      yield* setManifest(root, [KEEP], [tombstone]);
      yield* release(root, '1.0.1');

      yield* setManifest(root, [KEEP], [{ ...tombstone, since: '1.1.0' }]);
      const changed = (yield* checkRetired(root)).findings;
      Vitest.expect(changed).toHaveLength(1);
      Vitest.expect(changed[0]).toContain('skill:mf-demo-old tombstone changed');

      yield* setManifest(root, [KEEP]);
      const gone = (yield* checkRetired(root)).findings;
      Vitest.expect(gone).toHaveLength(1);
      Vitest.expect(gone[0]).toContain('skill:mf-demo-old tombstone is gone');

      yield* setManifest(root, [OLD, KEEP]);
      Vitest.expect((yield* checkRetired(root)).findings).toStrictEqual([]);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect("fails when a new tombstone's hash is not the hash of the tag's copy", () =>
    Effect.gen(function* () {
      const root = yield* released;

      const expected = yield* hashArtifact(
        root,
        'packages/mf-demo/prompts/mf-demo-keep.json',
        'file',
      );

      yield* setManifest(
        root,
        [OLD],
        [
          {
            kind: 'prompt',
            name: 'mf-demo-keep',
            since: '1.0.1',
            hash: `sha256-${'0'.repeat(64)}`,
          },
        ],
      );
      const findings = (yield* checkRetired(root)).findings;

      Vitest.expect(findings).toHaveLength(1);
      Vitest.expect(findings[0]).toContain(`Set "hash" to ${expected}`);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('fails and names git fetch --tags when no release tag is reachable', () =>
    Effect.gen(function* () {
      const root = yield* fixture;
      const findings = (yield* checkRetired(root)).findings;

      Vitest.expect(findings).toHaveLength(1);
      Vitest.expect(findings[0]).toContain('Run: git fetch --tags');
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('notes a package that has not released yet when another has', () =>
    Effect.gen(function* () {
      const root = yield* released;
      yield* write(root, 'packages/mf-new/package.json', toJson({ name: '@fixture/new' }));
      yield* write(root, 'packages/mf-new/skills/mf-new-one/SKILL.md', '# one\n');
      yield* setManifest(
        root,
        [
          {
            ...OLD,
            name: 'mf-new-one',
            source: 'skills/mf-new-one',
            target: '.agents/skills/mf-new-one',
          },
        ],
        [],
        'mf-new',
      );

      Vitest.expect(yield* checkRetired(root)).toStrictEqual({
        compared: 1,
        notes: ['@fixture/new: no release tag reachable from HEAD, so nothing to compare'],
        findings: [],
      });
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('passes on this repository at HEAD', () =>
    Effect.gen(function* () {
      const result = yield* checkRetired(REPO_ROOT);

      Vitest.expect(result.findings).toStrictEqual([]);
      Vitest.expect(result.compared).toBeGreaterThan(0);
    }).pipe(Effect.provide(TestLive)),
  );
});
