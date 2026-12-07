import { NodeFileSystem, NodePath } from '@effect/platform-node';
import { join } from 'node:path';
import { Effect, Layer } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import * as Vitest from '@effect/vitest';
import * as Cli from '../index.js';
import * as Interactive from '../../interactive/index.js';
import { ProfileStore } from '../../../services/index.js';

/** Platform layers plus the store, for headless CLI tests. */
const NodeLive = Layer.mergeAll(NodeFileSystem.layer, NodePath.layer);

const TestLive = Layer.provide(ProfileStore.Default, NodeLive);

/** Notify-only UI: dialogs reject so any prompt attempt fails the test. */
const scriptedUi = (notifies: Array<string>): Interactive.InteractiveUi => ({
  select: () => Promise.reject(new Error('CLI must not prompt')),
  confirm: () => Promise.reject(new Error('CLI must not prompt')),
  input: () => Promise.reject(new Error('CLI must not prompt')),
  notify: (message) => {
    notifies.push(message);
  },
});

/**
 * Run `fn` with a fresh temp working directory, auto-deleted afterwards.
 * @param fn - test body receiving the directory
 * @returns Effect completing with the body value
 */
const withTempDir = (
  fn: (dir: string) => Effect.Effect<void, string, ProfileStore.ProfileStore>,
): Effect.Effect<void, string> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-profiles-cli-' });

    return yield* fn(dir).pipe(Effect.provide(TestLive));
  }).pipe(
    Effect.provide(NodeLive),
    Effect.mapError((error) => String(error)),
    Effect.scoped,
  );

Vitest.describe('Cli.parseCliArgs', () => {
  Vitest.it('parses create flags in both --flag value and --flag=value forms', () => {
    Vitest.expect(
      Cli.parseCliArgs(
        'create reviewer --description "Reviews code" --model a/m --skills x,y --instructions "Be strict" --checklist "First; Second"',
      ),
    ).toStrictEqual({
      kind: 'Create',
      name: 'reviewer',
      fields: {
        description: 'Reviews code',
        model: 'a/m',
        skills: ['x', 'y'],
        instructions: 'Be strict',
        checklist: ['First', 'Second'],
      },
    });
    Vitest.expect(Cli.parseCliArgs('modify reviewer --description=New --skills=')).toStrictEqual({
      kind: 'Modify',
      name: 'reviewer',
      fields: {
        description: 'New',
        model: undefined,
        skills: undefined,
        instructions: undefined,
        checklist: undefined,
      },
    });
  });

  Vitest.it('falls back to Help on empty, unknown, or incomplete input', () => {
    Vitest.expect(Cli.parseCliArgs('')).toStrictEqual({ kind: 'Help' });
    Vitest.expect(Cli.parseCliArgs('frobnicate')).toStrictEqual({ kind: 'Help' });
    Vitest.expect(Cli.parseCliArgs('show')).toStrictEqual({ kind: 'Help' });
    Vitest.expect(Cli.parseCliArgs('create reviewer --bogus x')).toStrictEqual({ kind: 'Help' });
  });

  Vitest.it('parses verify as the whole store or a list of names', () => {
    Vitest.expect(Cli.parseCliArgs('verify')).toStrictEqual({
      kind: 'Verify',
      names: [],
      strict: false,
    });
    Vitest.expect(Cli.parseCliArgs('verify alpha')).toStrictEqual({
      kind: 'Verify',
      names: ['alpha'],
      strict: false,
    });
    Vitest.expect(Cli.parseCliArgs('verify alpha beta')).toStrictEqual({
      kind: 'Verify',
      names: ['alpha', 'beta'],
      strict: false,
    });
    Vitest.expect(Cli.parseCliArgs('verify --strict alpha')).toStrictEqual({
      kind: 'Verify',
      names: ['alpha'],
      strict: true,
    });
    Vitest.expect(Cli.parseCliArgs('verify --bogus')).toStrictEqual({ kind: 'Help' });
  });

  Vitest.it('parses doctor in repair and report-only modes', () => {
    Vitest.expect(Cli.parseCliArgs('doctor')).toStrictEqual({
      kind: 'Doctor',
      check: false,
      dir: undefined,
    });
    Vitest.expect(Cli.parseCliArgs('doctor --check')).toStrictEqual({
      kind: 'Doctor',
      check: true,
      dir: undefined,
    });
    Vitest.expect(Cli.parseCliArgs('doctor --check --dir /tmp/ws')).toStrictEqual({
      kind: 'Doctor',
      check: true,
      dir: '/tmp/ws',
    });
    Vitest.expect(Cli.parseCliArgs('doctor --bogus')).toStrictEqual({ kind: 'Help' });
  });
});

Vitest.describe('Cli.run', () => {
  Vitest.it.effect('creates, shows, modifies, lists, and deletes without prompting', () =>
    Effect.gen(function* () {
      const notifies: Array<string> = [];
      const ui = scriptedUi(notifies);
      yield* withTempDir((dir) =>
        Effect.gen(function* () {
          yield* Cli.run(
            'create code-reviewer --description "Reviews code" --model anthropic/m --skills mf-profiles-create --instructions "Be strict." --checklist "Flag issues; Cite files"',
            ui,
            dir,
          );
          yield* Cli.run('show code-reviewer', ui, dir);
          yield* Cli.run('modify code-reviewer --description "Reviews code fast"', ui, dir);
          yield* Cli.run('list', ui, dir);
          yield* Cli.run('delete code-reviewer', ui, dir);
          yield* Cli.run('list', ui, dir);
        }),
      );
      Vitest.expect(notifies[0]).toBe("Saved profile 'code-reviewer'.");
      Vitest.expect(notifies[1]).toContain('code-reviewer — Reviews code');
      Vitest.expect(notifies[1]).toContain('model: anthropic/m');
      Vitest.expect(notifies[1]).toContain('skills: mf-profiles-create');
      Vitest.expect(notifies[2]).toBe("Saved profile 'code-reviewer'.");
      Vitest.expect(notifies[3]).toContain('• code-reviewer — Reviews code fast');
      Vitest.expect(notifies[4]).toBe("Deleted profile 'code-reviewer'.");
      Vitest.expect(notifies[5]).toContain('No profiles yet');
    }),
  );

  Vitest.it.effect('fails create without a description or with a bad slug', () =>
    Effect.gen(function* () {
      const ui = scriptedUi([]);
      yield* withTempDir((dir) =>
        Effect.gen(function* () {
          const missing = yield* Cli.run('create x', ui, dir).pipe(
            Effect.flip,
            Effect.mapError(() => 'should have failed'),
          );

          Vitest.expect(missing).toContain('--description');

          const badSlug = yield* Cli.run('create "Bad Name" --description d', ui, dir).pipe(
            Effect.flip,
            Effect.mapError(() => 'should have failed'),
          );

          Vitest.expect(badSlug).toContain('kebab-case');

          const unknown = yield* Cli.run('show nope', ui, dir).pipe(
            Effect.flip,
            Effect.mapError(() => 'should have failed'),
          );

          Vitest.expect(unknown).toContain("Unknown profile 'nope'");
        }),
      );
    }),
  );
});

Vitest.describe('Cli verify', () => {
  Vitest.it.effect('verifies only the named profile', () =>
    withTempDir((dir) =>
      Effect.gen(function* () {
        const create =
          'create %s --description "Does X." --instructions "Do X." --checklist "Done"';

        yield* Cli.run(create.replace('%s', 'alpha'), scriptedUi([]), dir);
        yield* Cli.run(create.replace('%s', 'beta'), scriptedUi([]), dir);

        const notifies: Array<string> = [];
        yield* Cli.run('verify alpha', scriptedUi(notifies), dir);
        Vitest.expect(notifies.some((message) => message.includes("'alpha'"))).toBe(true);
        Vitest.expect(notifies.some((message) => message.includes("'beta'"))).toBe(false);
      }),
    ),
  );

  Vitest.it.effect('fails when a named profile is missing', () =>
    withTempDir((dir) =>
      Effect.gen(function* () {
        yield* Cli.run(
          'create alpha --description "Does X." --instructions "Do X." --checklist "Done"',
          scriptedUi([]),
          dir,
        );

        const error = yield* Cli.run('verify ghost', scriptedUi([]), dir).pipe(
          Effect.flip,
          Effect.mapError(() => 'should have failed'),
        );

        Vitest.expect(error).toContain('[ghost]');
        Vitest.expect(error).toContain('Profile not found.');
      }),
    ),
  );
});

Vitest.describe('Cli list --status', () => {
  Vitest.it('parses --status and rejects unknown flags', () => {
    Vitest.expect(Cli.parseCliArgs('list --status=invalid')).toStrictEqual({
      kind: 'List',
      status: 'invalid',
    });
    Vitest.expect(Cli.parseCliArgs('list')).toStrictEqual({ kind: 'List', status: undefined });
    Vitest.expect(Cli.parseCliArgs('list --bogus')).toStrictEqual({ kind: 'Help' });
  });

  Vitest.it('treats an absent or empty status as no filter', () => {
    Vitest.expect(Cli.resolveListStatus(undefined).pipe(Effect.runSync)).toBeUndefined();
    Vitest.expect(Cli.resolveListStatus('').pipe(Effect.runSync)).toBeUndefined();
    Vitest.expect(Cli.resolveListStatus('valid').pipe(Effect.runSync)).toBe('valid');
    Vitest.expect(Cli.resolveListStatus('invalid').pipe(Effect.runSync)).toBe('invalid');
  });

  Vitest.it.effect('refuses an unknown status, naming the accepted values', () =>
    Effect.gen(function* () {
      const error = yield* Cli.resolveListStatus('bogus').pipe(Effect.flip);
      Vitest.expect(error).toContain("Unknown status 'bogus'");
      Vitest.expect(error).toContain('valid, invalid');
    }),
  );

  Vitest.it.effect('keeps only profiles whose file matches the status', () =>
    withTempDir((dir) =>
      Effect.gen(function* () {
        yield* Cli.run(
          'create reviewer --description "Reviews code" --instructions "Be strict." --checklist "Flag issues"',
          scriptedUi([]),
          dir,
        );
        const empty: Array<string> = [];
        yield* Cli.run('list --status invalid', scriptedUi(empty), dir);
        Vitest.expect(empty.join('\n')).toBe("No profiles with status 'invalid'.");

        yield* Effect.gen(function* () {
          const fs = yield* FileSystem;
          const badDir = join(dir, '.agents', '@montflow', 'profiles', 'bad');
          yield* fs.makeDirectory(badDir, { recursive: true });
          yield* fs.writeFileString(
            join(badDir, 'PROFILE.md'),
            '---\nname: bad\ndescription: Missing the checklist.\n---\n\n# bad\n\n## Instructions\n\nDo things.\n',
          );
        }).pipe(
          Effect.mapError((error) => String(error)),
          Effect.provide(NodeLive),
        );

        const valid: Array<string> = [];
        yield* Cli.run('list --status valid', scriptedUi(valid), dir);
        Vitest.expect(valid.join('\n')).toContain('reviewer');
        Vitest.expect(valid.join('\n')).not.toContain('bad');

        const invalid: Array<string> = [];
        yield* Cli.run('list --status invalid', scriptedUi(invalid), dir);
        Vitest.expect(invalid.join('\n')).toContain('bad');
        Vitest.expect(invalid.join('\n')).not.toContain('reviewer');
      }),
    ),
  );

  Vitest.it.effect(
    'surfaces a warning marker for a valid profile with a broken skill reference',
    () =>
      withTempDir((dir) =>
        Effect.gen(function* () {
          yield* Effect.gen(function* () {
            const fs = yield* FileSystem;
            const root = join(dir, '.agents', '@montflow', 'profiles');
            const skills = join(dir, '.agents', 'skills');
            yield* fs.makeDirectory(join(root, 'mf-profiles-effect-reviewer'), { recursive: true });
            yield* fs.makeDirectory(join(skills, 'effect'), { recursive: true });
            yield* fs.writeFileString(join(skills, 'effect', 'SKILL.md'), '# effect\n');
            yield* fs.writeFileString(
              join(root, 'mf-profiles-effect-reviewer', 'PROFILE.md'),
              `---\nname: mf-profiles-effect-reviewer\ndescription: Reviews Effect code.\nskills:\n  - effect\n  - missing-skill\n---\n\n# Effect Reviewer\n\n## Instructions\n\nReview.\n\n## Review Checklist\n\n- [ ] Done\n`,
            );
          }).pipe(
            Effect.mapError((error) => String(error)),
            Effect.provide(NodeLive),
          );

          const shown: Array<string> = [];
          yield* Cli.run('list --status valid', scriptedUi(shown), dir);
          Vitest.expect(shown.join('\n')).toContain('mf-profiles-effect-reviewer');
          Vitest.expect(shown.join('\n')).toContain('(1 warning)');
        }),
      ),
  );
});
