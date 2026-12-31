import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { CONFIG_FILE } from '@montflow/cli';
import { conform, MODES, type Mode } from '@montflow/cli/testing';
import { Effect, Layer, Path, Schema } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Engines, makeCommand } from '../index.js';

/**
 * Every top-level `mf mode` command that prints records, run through the
 * output contract in each mode and compared to a stored snapshot.
 *
 * Roots are relative to the package directory (the test runner's working
 * directory) and the environment is pinned, so the paths and slot states in
 * the snapshots are the same on every machine.
 */

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const BASE = 'node_modules/.cache/mf-mode-conformance';

/** What the commands read from the environment, pinned for one case under its root. */
const envOf = (root: string) => ({
  PATH: `${root}/bin`,
  XDG_CONFIG_HOME: `${root}/xdg`,
  HOME: `${root}/home`,
  MF_MODE_HARNESS: 'claude-code',
  MF_MODE_WORKSPACE_CONFIG: '',
  MF_MODE_BROWSER: '',
  CLAUDECODE: '',
  OPENCODE: '',
  CODEX_THREAD_ID: '',
  ANTIGRAVITY_AGENT: '',
  ANTIGRAVITY_CONVERSATION_ID: '',
});

/** Pins the environment for the scope and restores the previous values after it. */
const pinnedEnv = (pinned: Readonly<Record<string, string>>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      // oxlint-disable-next-line montflow/no-process-env -- test fixture: the commands under test read the process environment; it is pinned here and restored on release.
      const env = process.env;
      const saved = Object.fromEntries(Object.keys(pinned).map((key) => [key, env[key]]));
      Object.assign(env, pinned);

      return saved;
    }),
    (saved) =>
      Effect.sync(() => {
        // oxlint-disable-next-line montflow/no-process-env -- restores what pinnedEnv replaced.
        const env = process.env;

        for (const [key, value] of Object.entries(saved)) {
          if (value === undefined) delete env[key];
          else env[key] = value;
        }
      }),
  );

/** A fresh relative root for one case, with a fake `codex` on its pinned PATH; removed afterwards. */
const withRoot = <A, E, R>(name: string, use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path.Path;
    const root = `${BASE}/${name}`;
    yield* Effect.acquireRelease(fs.remove(root, { recursive: true, force: true }), () =>
      fs
        .remove(root, { recursive: true, force: true })
        .pipe(Effect.ignore({ log: 'Warn', message: 'Could not remove the conformance root' })),
    );
    const bin = path.join(root, 'bin');
    yield* fs.makeDirectory(bin, { recursive: true });
    yield* fs.writeFileString(path.join(bin, 'codex'), '#!/bin/sh\nexit 0\n');
    yield* fs.chmod(path.join(bin, 'codex'), 0o755);
    yield* pinnedEnv(envOf(root));

    return yield* use(root);
  }).pipe(
    Effect.scoped,
    Effect.provide(Engines.StoreLive.pipe(Layer.provideMerge(NodeServices.layer))),
  );

const snapshot = (name: string): string =>
  new URL(`./snapshots/${name}.json`, import.meta.url).pathname;

const conforms = (name: string, args: ReadonlyArray<string>, modes: ReadonlyArray<Mode> = MODES) =>
  Effect.promise(() =>
    conform({ command: makeCommand(), args, snapshot: snapshot(name), program: 'mf mode', modes }),
  );

/** `--verbose` adds doctor's `source`, the absolute payload path on this machine. */
const DOCTOR_MODES: ReadonlyArray<Mode> = ['agent', 'json', 'human', 'count'];

const writeFile = Effect.fnUntraced(function* (file: string, text: string) {
  const fs = yield* FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(path.dirname(file), { recursive: true });
  yield* fs.writeFileString(file, text);
});

Vitest.describe('mf mode conformance', () => {
  Vitest.it.effect('doctor conforms', () =>
    withRoot('doctor', (root) =>
      conforms('doctor', ['doctor', '--check', '--dir', root], DOCTOR_MODES),
    ),
  );

  Vitest.it.effect('doctor status filter conforms', () =>
    withRoot('doctor-status', (root) =>
      conforms(
        'doctor-status',
        ['doctor', '--check', '--status', 'missing', '--dir', root],
        DOCTOR_MODES,
      ),
    ),
  );

  Vitest.it.effect('doctor status outside the set is a usage error', () =>
    withRoot('doctor-status-bad', (root) =>
      conforms('doctor-status-bad', ['doctor', '--check', '--status', 'bogus', '--dir', root]),
    ),
  );

  Vitest.it.effect('doctor name glob conforms', () =>
    withRoot('doctor-name', (root) =>
      conforms('doctor-name', [
        'doctor',
        '--check',
        '--name',
        'mf-mode-g*',
        '--names-only',
        '--dir',
        root,
      ]),
    ),
  );

  Vitest.it.effect('roles conforms', () =>
    withRoot('roles', (root) =>
      Effect.gen(function* () {
        yield* Engines.set(root, 'feature', ['claude-code:opus:xhigh,codex:gpt-5.5:high']);
        yield* Engines.set(root, 'arena-runners', ['claude-code:opus', 'codex:gpt-5.5:high']);
        yield* conforms('roles', ['roles', '--dir', root]);
      }),
    ),
  );

  Vitest.it.effect('roles name glob conforms', () =>
    withRoot('roles-name', (root) =>
      Effect.gen(function* () {
        yield* conforms('roles-name', ['roles', '--name', 'arena-*', '--dir', root]);
      }),
    ),
  );

  Vitest.it.effect('roles names-only conforms', () =>
    withRoot('roles-names-only', (root) =>
      Effect.gen(function* () {
        yield* conforms('roles-names-only', ['roles', 'show', '--names-only', '--dir', root]);
      }),
    ),
  );

  Vitest.it.effect('roles names-only with fields is a usage error', () =>
    withRoot('roles-names-only-fields', (root) =>
      Effect.gen(function* () {
        yield* conforms('roles-names-only-fields', [
          'roles',
          'show',
          '--names-only',
          '--fields',
          'seats',
          '--dir',
          root,
        ]);
      }),
    ),
  );

  Vitest.it.effect('workspace name glob conforms', () =>
    withRoot('workspace-name', (root) =>
      Effect.gen(function* () {
        yield* writeFile(
          `${root}/${CONFIG_FILE}`,
          toJson({ mode: { workspace: { extends: ['herdr-tui', 'github'] } } }),
        );
        yield* conforms('workspace-name', [
          'workspace',
          'resolve',
          '--name',
          'workspace.*',
          '--names-only',
          '--dir',
          root,
        ]);
      }),
    ),
  );

  Vitest.it.effect('issue name glob conforms', () =>
    withRoot('issue-name', (root) =>
      Effect.gen(function* () {
        yield* writeFile(
          `${root}/${CONFIG_FILE}`,
          toJson({ mode: { workspace: { extends: ['herdr-tui', 'github'] } } }),
        );
        yield* conforms('issue-name', ['issue', '--name', 'issue.v*', '--dir', root]);
      }),
    ),
  );

  Vitest.it.effect('verify conforms', () =>
    withRoot('verify', (root) =>
      Effect.gen(function* () {
        yield* writeFile(
          `${root}/${CONFIG_FILE}`,
          toJson({ mode: { roles: { feature: [[{ harness: 'codex', model: 'fable' }]] } } }),
        );
        yield* conforms('verify', ['verify', '--dir', root]);
      }),
    ),
  );

  Vitest.it.effect('dispatch conforms', () =>
    withRoot('dispatch', (root) =>
      Effect.gen(function* () {
        yield* Engines.set(root, 'arena-runners', ['claude-code:opus', 'codex:gpt-5.5:high']);
        yield* writeFile(`${root}/brief.md`, 'Fix the bug.\n');
        yield* conforms('dispatch', [
          'dispatch',
          'arena-runners',
          '--seat',
          '2',
          '--brief',
          `${root}/brief.md`,
          '--profile',
          'none',
          '--dry-run',
          '--dir',
          root,
        ]);
      }),
    ),
  );

  // The file paths are absolute (resolved against --dir), so this case prints the fields that are not paths.
  Vitest.it.effect('report conforms', () =>
    withRoot('report', (root) =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        yield* fs.copyFile(
          path.resolve(
            import.meta.dirname,
            '../../../../skills/mf-mode-observe/references/example.trace.jsonl',
          ),
          path.join(root, 'example.trace.jsonl'),
        );
        yield* conforms('report', [
          'report',
          'example.trace.jsonl',
          '--out',
          root,
          '--no-images',
          '--fields',
          'images,reason,events,problems,next',
          '--dir',
          root,
        ]);
      }),
    ),
  );

  Vitest.it.effect('pr conforms', () =>
    withRoot('pr', (root) =>
      Effect.gen(function* () {
        yield* writeFile(`${root}/body.md`, '## Summary\n\nShip it.\n');
        yield* conforms('pr', ['pr', 'check', '--body-file', 'body.md', '--dir', root]);
      }),
    ),
  );

  Vitest.it.effect('research check conforms', () =>
    withRoot('research-check', (root) =>
      Effect.gen(function* () {
        yield* writeFile(
          `${root}/scratchpad/demo/report.md`,
          [
            '# Demo research report',
            '',
            '## Answer and executive summary',
            'The answer is supported by the primary source [S1].',
            '',
            '## Method and scope',
            'Searched primary documents only.',
            '',
            '## Findings by topic',
            'One measured finding.',
            '',
            '## Diagrams and tables',
            '```mermaid',
            'flowchart LR',
            '  A[Question] --> B[Answer]',
            '```',
            '',
            '## What to spot-check',
            'Check the cited passage.',
            '',
            '## Assumptions and confidence',
            'Confidence is high.',
            '',
            '## Conflicts and evidence quality',
            'No conflicts.',
            '',
            '## Open questions and gaps',
            'No open questions or gaps.',
            '',
            '## Sources',
            '| ID | Source |',
            '| --- | --- |',
            '| S1 | Primary source |',
            '',
            '## Experiment artifacts and paths',
            'No experiments.',
            '',
            '## Glossary',
            'Term: definition.',
            '',
          ].join('\n'),
        );
        yield* conforms('research-check', [
          'research',
          'check',
          '--workspace',
          'demo',
          '--mode',
          'light',
          '--dir',
          root,
        ]);
      }),
    ),
  );

  Vitest.it.effect('workspace conforms', () =>
    withRoot('workspace', (root) =>
      Effect.gen(function* () {
        yield* writeFile(
          `${root}/${CONFIG_FILE}`,
          toJson({ mode: { workspace: { extends: ['herdr-tui', 'github'] } } }),
        );
        yield* conforms('workspace', ['workspace', '--dir', root]);
      }),
    ),
  );

  Vitest.it.effect('issue conforms', () =>
    withRoot('issue', (root) =>
      Effect.gen(function* () {
        yield* writeFile(
          `${root}/${CONFIG_FILE}`,
          toJson({ mode: { workspace: { extends: ['herdr-tui', 'github'] } } }),
        );
        yield* conforms('issue', ['issue', '--dir', root]);
      }),
    ),
  );
});
