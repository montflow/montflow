import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { conform } from '@montflow/cli/testing';
import { Effect, FileSystem, Path, Schema } from 'effect';
import * as Cli from '../index.js';

const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown, { space: 2 }));

/** A prompt with one required and one optional variable. */
const audit = {
  name: 'audit',
  description: 'Audits.',
  template: 'Audit {{files}}{{#if scope}} in {{scope}}{{/if}}',
  variables: [{ name: 'files' }, { name: 'scope', required: false }],
  skills: [],
  model: '',
};

/** A prompt whose empty template is its only verification error. */
const bad = {
  name: 'bad',
  description: 'Broken.',
  template: '',
  variables: [],
  skills: [],
  model: '',
};

/**
 * A fresh prompt store at a fixed relative path, so the snapshot's recorded
 * arguments are the same on every machine. The directory lives under
 * `node_modules`, which git ignores.
 */
const freshRoot = (label: string, prompts: ReadonlyArray<{ readonly name: string }>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = path.join('node_modules', '.tmp', 'mf-prompts-conformance', label);
    yield* fs.remove(root, { recursive: true, force: true });
    const dir = path.join(root, '.agents', '@montflow', 'prompts');
    yield* fs.makeDirectory(dir, { recursive: true });

    for (const prompt of prompts) {
      yield* fs.writeFileString(path.join(dir, `${prompt.name}.json`), `${encode(prompt)}\n`);
    }

    return root;
  }).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);

const snapshot = (name: string): string => `${import.meta.dirname}/snapshots/${name}.json`;

/** `--verbose` adds doctor's `source`, the absolute payload path on this machine. */
const DOCTOR_MODES = ['agent', 'json', 'human', 'count'] as const;

const command = Cli.makeCommand();

Vitest.describe('mf prompts conformance', () => {
  Vitest.it('doctor', async () => {
    const root = await freshRoot('doctor', []);

    await conform({
      command,
      args: ['doctor', '--check', '--dir', root],
      snapshot: snapshot('doctor'),
      program: 'mf prompts',
      modes: DOCTOR_MODES,
    });
  });

  Vitest.it('list', async () => {
    const root = await freshRoot('list', [audit, bad]);

    await conform({
      command,
      args: ['list', '--dir', root],
      snapshot: snapshot('list'),
      program: 'mf prompts',
    });
  });

  Vitest.it('list --name keeps matching names', async () => {
    const root = await freshRoot('list-name', [audit, bad]);

    await conform({
      command,
      args: ['list', '--name', 'a*', '--dir', root],
      snapshot: snapshot('list-name'),
      program: 'mf prompts',
    });
  });

  Vitest.it('list --name with no match counts zero', async () => {
    const root = await freshRoot('list-name-none', [audit, bad]);

    await conform({
      command,
      args: ['list', '--name', 'z*', '--dir', root],
      snapshot: snapshot('list-name-none'),
      program: 'mf prompts',
    });
  });

  Vitest.it('list --names-only prints only names', async () => {
    const root = await freshRoot('list-names-only', [audit, bad]);

    await conform({
      command,
      args: ['list', '--names-only', '--dir', root],
      snapshot: snapshot('list-names-only'),
      program: 'mf prompts',
    });
  });

  Vitest.it('list --names-only with --fields is a usage error', async () => {
    const root = await freshRoot('list-names-only-fields', [audit, bad]);

    await conform({
      command,
      args: ['list', '--names-only', '--fields', 'warnings', '--dir', root],
      snapshot: snapshot('list-names-only-fields'),
      program: 'mf prompts',
    });
  });

  Vitest.it('doctor --names-only prints only skill names', async () => {
    const root = await freshRoot('doctor-names-only', []);

    await conform({
      command,
      args: ['doctor', '--check', '--names-only', '--dir', root],
      snapshot: snapshot('doctor-names-only'),
      program: 'mf prompts',
    });
  });

  Vitest.it('doctor --status keeps skills in one drift state', async () => {
    const root = await freshRoot('doctor-status', []);

    await conform({
      command,
      args: ['doctor', '--check', '--status', 'missing', '--dir', root],
      snapshot: snapshot('doctor-status'),
      program: 'mf prompts',
      modes: DOCTOR_MODES,
    });
  });

  Vitest.it('doctor --status with no match still exits on the full result', async () => {
    const root = await freshRoot('doctor-status-none', []);

    await conform({
      command,
      args: ['doctor', '--check', '--status', 'ok', '--dir', root],
      snapshot: snapshot('doctor-status-none'),
      program: 'mf prompts',
    });
  });

  Vitest.it('doctor --status rejects an unknown state', async () => {
    const root = await freshRoot('doctor-status-unknown', []);

    await conform({
      command,
      args: ['doctor', '--check', '--status', 'bogus', '--dir', root],
      snapshot: snapshot('doctor-status-unknown'),
      program: 'mf prompts',
    });
  });

  Vitest.it('doctor --name keeps matching skills', async () => {
    const root = await freshRoot('doctor-name', []);

    await conform({
      command,
      args: ['doctor', '--check', '--name', 'mf-prompts-c*', '--dir', root],
      snapshot: snapshot('doctor-name'),
      program: 'mf prompts',
      modes: DOCTOR_MODES,
    });
  });

  Vitest.it('inspect', async () => {
    const root = await freshRoot('inspect', [audit]);

    await conform({
      command,
      args: ['inspect', 'audit', '--dir', root],
      snapshot: snapshot('inspect'),
      program: 'mf prompts',
    });
  });

  Vitest.it('verify', async () => {
    const root = await freshRoot('verify', [audit, bad]);

    await conform({
      command,
      args: ['verify', '--all', '--dir', root],
      snapshot: snapshot('verify'),
      program: 'mf prompts',
    });
  });

  // The writers change the store, so each runs once, in the agent mode.
  Vitest.it('create', async () => {
    const root = await freshRoot('create', []);

    await conform({
      command,
      args: [
        'create',
        'audit',
        '--template',
        'Audit {{files}}',
        '--variable',
        'files',
        '--dir',
        root,
      ],
      snapshot: snapshot('create'),
      modes: ['agent'],
      program: 'mf prompts',
    });
  });

  Vitest.it('modify', async () => {
    const root = await freshRoot('modify', [audit]);

    await conform({
      command,
      args: ['modify', 'audit', '--description', 'Audits files.', '--dir', root],
      snapshot: snapshot('modify'),
      modes: ['agent'],
      program: 'mf prompts',
    });
  });

  Vitest.it('delete', async () => {
    const root = await freshRoot('delete', [audit]);

    await conform({
      command,
      args: ['delete', 'audit', '--dir', root],
      snapshot: snapshot('delete'),
      modes: ['agent'],
      program: 'mf prompts',
    });
  });
});
