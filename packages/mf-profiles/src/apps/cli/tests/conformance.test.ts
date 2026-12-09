import { NodeServices } from '@effect/platform-node';
import { conform } from '@montflow/cli/testing';
import * as Vitest from '@effect/vitest';
import { Effect, FileSystem } from 'effect';
import { makeCommand } from '../index.js';

/** A fixed-path root: one clean profile and one missing its checklist. */
const withRoot = <A, E, R>(name: string, use: (root: string) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    // Fixed path: the snapshot records the `--dir` argument, so it cannot be random.
    const root = `node_modules/.tmp/mf-profiles-conformance-${name}`;
    const profiles = `${root}/.agents/@montflow/profiles`;
    yield* fs.remove(root, { recursive: true, force: true });
    yield* Effect.addFinalizer(() =>
      fs.remove(root, { recursive: true, force: true }).pipe(Effect.orDie),
    );
    yield* fs.makeDirectory(`${profiles}/good`, { recursive: true });
    yield* fs.makeDirectory(`${profiles}/bad`, { recursive: true });
    yield* fs.writeFileString(
      `${profiles}/good/PROFILE.md`,
      '---\nname: good\ndescription: Does X.\n---\n\n# good\n\n## Instructions\n\nDo X.\n\n## Review Checklist\n\n- [ ] Done\n',
    );
    yield* fs.writeFileString(
      `${profiles}/bad/PROFILE.md`,
      '---\nname: bad\ndescription: Missing the checklist.\n---\n\n# bad\n\n## Instructions\n\nDo things.\n',
    );

    return yield* use(root);
  }).pipe(Effect.scoped, Effect.provide(NodeServices.layer));

const snapshot = (name: string): string =>
  new URL(`./snapshots/${name}.json`, import.meta.url).pathname;

const ALL_MODES = ['agent', 'verbose', 'json', 'human', 'count'] as const;

/** Doctor's verbose fields hold this machine's package path, so that mode is skipped. */
const DOCTOR_MODES = ['agent', 'json', 'human', 'count'] as const;

/** One case: `command extra... --dir <fixture>`, stored as `<snapshot>.json`. */
const conforms = (
  snapshotName: string,
  extra: ReadonlyArray<string> = [],
  modes: ReadonlyArray<(typeof ALL_MODES)[number]> = ALL_MODES,
  command: string = snapshotName,
) =>
  Vitest.it.effect(`${snapshotName} conforms`, () =>
    withRoot(snapshotName, (root) =>
      Effect.promise(() =>
        conform({
          command: makeCommand(),
          args: [command, ...extra, '--dir', root],
          snapshot: snapshot(snapshotName),
          program: 'mf profiles',
          modes,
        }),
      ),
    ),
  );

Vitest.describe('mf profiles conformance', () => {
  conforms('list');
  conforms('verify');
  conforms('doctor', ['--check'], DOCTOR_MODES);

  conforms('list-name', ['--name', 'g*'], ALL_MODES, 'list');
  conforms('list-name-none', ['--name', 'x*'], ALL_MODES, 'list');
  conforms('verify-name', ['--name', 'b*'], ALL_MODES, 'verify');
  conforms('verify-name-clean', ['--name', 'g*'], ALL_MODES, 'verify');
  conforms('doctor-name', ['--check', '--name', 'mf-profiles-b*'], DOCTOR_MODES, 'doctor');

  conforms('list-names-only', ['--names-only'], ALL_MODES, 'list');
  conforms('list-names-only-fields', ['--names-only', '--fields', 'name'], ALL_MODES, 'list');
  conforms('doctor-names-only', ['--check', '--names-only'], DOCTOR_MODES, 'doctor');

  conforms('doctor-status-missing', ['--check', '--status', 'missing'], DOCTOR_MODES, 'doctor');
  conforms('doctor-status-ok', ['--check', '--status', 'ok'], DOCTOR_MODES, 'doctor');
  conforms('doctor-status-unknown', ['--check', '--status', 'bogus'], DOCTOR_MODES, 'doctor');

  conforms('show-section-missing', ['good', '--section', 'Nope'], ALL_MODES, 'show');
});
