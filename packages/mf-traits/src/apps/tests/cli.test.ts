import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import {
  CONFIG_FILE,
  INSTALL_ROOT,
  hashArtifact,
  readLock,
  runCli,
  writeLock,
} from '@montflow/cli';
import { Effect, FileSystem, Schema } from 'effect';
import { makeCommand } from '../cli.js';

const { expect } = Vitest;

const workspace = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-traits-' });

  const run = (...args: string[]) =>
    runCli(makeCommand(), [...args, '--dir', root], { version: '1.0.0', program: 'mf traits' });

  const store = `${root}/.agents/traits`;

  return { fs, root, run, store, file: `${store}/retries.md` };
});

const fields = [
  '--subject',
  'Service tests',
  '--requirement',
  'Observe service calls.',
  '--purpose',
  'Protect behavior: #1',
];

const json = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));

Vitest.layer(NodeServices.layer)('mf traits', (it) => {
  it.effect('reads an empty workspace without writes and round-trips a scoped criterion', () =>
    Effect.gen(function* () {
      const { fs, root, run, file } = yield* workspace;
      expect((yield* run('list', '--json')).stdout.trim()).toBe('[]');
      expect(yield* fs.readDirectory(root)).toEqual([]);
      const body = '## Example\n\nCount calls.\n---\n';
      expect(
        (yield* run('create', 'retries', ...fields, '--body', body, '--author', 'Platform'))
          .exitCode,
      ).toBe(0);
      expect(
        (yield* run(
          'modify',
          'retries',
          '--applicability',
          'Exclude schedules.',
          '--source',
          'docs/testing.md#retries',
        )).exitCode,
      ).toBe(0);
      expect((yield* run('verify', 'retries', '--count')).stdout.trim()).toBe('0');
      expect((yield* run('list', '--fields', 'name')).stdout).toBe('name=retries\n');
      expect(json((yield* run('show', 'retries', '--json')).stdout)).toEqual([
        {
          name: 'retries',
          subject: 'Service tests',
          requirement: 'Observe service calls.',
          purpose: 'Protect behavior: #1',
          applicability: 'Exclude schedules.',
          body,
          author: 'Platform',
          source: 'docs/testing.md#retries',
        },
      ]);
      expect((yield* fs.readFileString(file)).endsWith(body)).toBe(true);
    }),
  );

  it.effect(
    'rejects unsafe names, invalid flags, overwrites and invalid patches before changing data',
    () =>
      Effect.gen(function* () {
        const { fs, run, root, file } = yield* workspace;

        for (const key of ['../escape', 'trait-foo', 'UPPER', 'a'.repeat(81)]) {
          expect((yield* run('create', key, ...fields)).exitCode).not.toBe(0);
        }

        expect((yield* run('create', 'retries', ...fields, '--fields', 'typo')).exitCode).toBe(2);
        expect(yield* fs.readDirectory(root)).toEqual([]);
        yield* run('create', 'retries', ...fields);
        const before = yield* fs.readFileString(file);
        expect((yield* run('create', 'retries', ...fields, '--body', 'oops')).stderr).toContain(
          'already exists',
        );
        expect((yield* run('modify', 'retries', '--subject', ' ')).stderr).toContain('subject');
        expect((yield* run('modify', 'retries', '--source', ' ')).stderr).toContain('source');
        expect(
          (yield* run('modify', 'retries', '--purpose', 'new', '--human', '--json')).exitCode,
        ).toBe(2);
        expect(yield* fs.readFileString(file)).toBe(before);
      }),
  );

  it.effect('reports malformed YAML, missing fields and conflicting declarations with paths', () =>
    Effect.gen(function* () {
      const { fs, run, store, file } = yield* workspace;
      yield* fs.makeDirectory(store, { recursive: true });
      yield* fs.writeFileString(
        file,
        '---\r\nname: retries\r\nsubject: tests\r\nrequirement: >-\r\n  Observe calls.\r\npurpose: Stability.\r\n---\r\nExample',
      );
      yield* fs.writeFileString(`${store}/bad.md`, '---\nname: [\n---\n');
      yield* fs.writeFileString(`${store}/short.md`, '---\nname: short\n---\n');
      expect((yield* run('verify', 'retries')).exitCode).toBe(0);
      expect((yield* run('show', 'retries', '--fields', 'author,source')).stdout).toBe(
        'author="" source=""\n',
      );
      yield* fs.writeFileString(`${store}/copy.md`, yield* fs.readFileString(file));
      const report = yield* run('verify', '--json');
      expect(report.exitCode).toBe(1);

      for (const text of [
        'bad.md',
        'Invalid YAML',
        'short.md',
        'subject',
        'copy.md',
        'Duplicate name',
        'retries.md',
      ])
        expect(report.stdout).toContain(text);
      expect((yield* run('show', 'retries')).exitCode).toBe(1);
    }),
  );

  it.effect('rejects a symlinked store before writing', () =>
    Effect.gen(function* () {
      const { fs, run, root, store } = yield* workspace;
      const outside = yield* fs.makeTempDirectoryScoped();
      yield* fs.makeDirectory(`${root}/.agents`);
      yield* fs.symlink(outside, store);
      expect((yield* run('create', 'retries', ...fields)).exitCode).toBe(1);
      expect(yield* fs.readDirectory(outside)).toEqual([]);
    }),
  );

  it.effect('doctor installs the required pack and leaves repository Markdown alone', () =>
    Effect.gen(function* () {
      const { fs, run, root, file } = yield* workspace;
      yield* run('create', 'retries', ...fields);
      const before = yield* fs.readFileString(file);
      expect((yield* run('doctor', '--check')).exitCode).toBe(1);
      expect(yield* readLock(root)).toBeUndefined();
      expect((yield* run('doctor')).exitCode).toBe(0);
      expect((yield* run('doctor', '--check')).exitCode).toBe(0);
      const lock = yield* readLock(root);
      expect(Object.keys(lock?.artifacts ?? {}).toSorted()).toEqual([
        `${INSTALL_ROOT.trait}/explain-surprises-not-statements.md`,
        ...['create', 'modify', 'review', 'scan'].map(
          (action) => `.agents/skills/mf-traits-${action}`,
        ),
      ]);
      expect(
        (yield* run('show', 'explain-surprises-not-statements', '--fields', 'author')).stdout,
      ).toBe('author="Devin Jameson"\n');
      expect((yield* run('show', 'tag-each-failure-reason')).exitCode).toBe(1);
      expect(yield* fs.readFileString(file)).toBe(before);
    }),
  );

  it.effect('installs and retires the optional pack while preserving overrides', () =>
    Effect.gen(function* () {
      const { fs, root, run } = yield* workspace;
      const name = 'tag-each-failure-reason';
      const packaged = `${root}/${INSTALL_ROOT.trait}/${name}.md`;
      const extension = `${root}/${INSTALL_ROOT.trait}/extensions/${name}.md`;

      const configure = (effect: boolean) =>
        fs.writeFileString(
          `${root}/${CONFIG_FILE}`,
          effect ? '{"traits":{"pack":{"effect":true}}}' : '{"traits":{"pack":{"effect":false}}}',
        );

      expect((yield* run('doctor')).exitCode).toBe(0);
      yield* configure(true);
      expect((yield* run('doctor', '--check')).exitCode).toBe(1);
      expect(yield* fs.exists(packaged)).toBe(false);
      expect((yield* run('doctor')).exitCode).toBe(0);
      const base = yield* fs.readFileString(packaged);

      expect(
        (yield* run('modify', name, '--requirement', 'Model the reasons our callers handle.'))
          .exitCode,
      ).toBe(0);
      const local = yield* fs.readFileString(extension);
      expect(yield* fs.readFileString(packaged)).toBe(base);
      expect(
        (yield* run('list', '--fields', 'name')).stdout.match(new RegExp(name, 'g')),
      ).toHaveLength(1);
      expect((yield* run('verify', name)).exitCode).toBe(0);
      expect((yield* run('show', name, '--fields', 'requirement')).stdout).toContain('our callers');
      expect((yield* run('doctor', '--check')).exitCode).toBe(0);

      yield* configure(false);
      expect((yield* run('doctor', '--check')).exitCode).toBe(1);
      expect(yield* fs.exists(packaged)).toBe(true);
      expect((yield* run('doctor')).exitCode).toBe(0);
      expect(yield* fs.exists(packaged)).toBe(false);
      expect(yield* fs.readFileString(extension)).toBe(local);
      expect((yield* run('show', name)).stdout).toContain('our callers');
    }),
  );

  it.effect(
    'doctor retires an installed unedited mf-traits-apply copy in an existing workspace',
    () =>
      Effect.gen(function* () {
        const { fs, root, run } = yield* workspace;
        expect((yield* run('doctor')).exitCode).toBe(0);

        const retiredTarget = '.agents/skills/mf-traits-apply';
        yield* fs.makeDirectory(`${root}/${retiredTarget}`, { recursive: true });
        yield* fs.writeFileString(
          `${root}/${retiredTarget}/SKILL.md`,
          '---\nname: mf-traits-apply\ndescription: retired\n---\n',
        );
        const retiredHash = yield* hashArtifact(root, retiredTarget, 'tree');
        const lock = yield* readLock(root);
        expect(lock).toBeDefined();

        yield* writeLock(root, {
          montflow: lock!.montflow,
          artifacts: {
            ...lock!.artifacts,
            [retiredTarget]: {
              kind: 'skill',
              package: '@montflow/traits',
              hash: retiredHash,
            },
          },
        });

        expect((yield* run('doctor', '--check')).exitCode).toBe(1);
        expect(yield* fs.exists(`${root}/${retiredTarget}`)).toBe(true);
        expect((yield* run('doctor')).exitCode).toBe(0);
        expect(yield* fs.exists(`${root}/${retiredTarget}`)).toBe(false);
        expect((yield* run('doctor', '--check')).exitCode).toBe(0);
      }),
  );
});
