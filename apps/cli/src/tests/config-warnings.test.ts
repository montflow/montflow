import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { Console, Effect, FileSystem, Path } from 'effect';
import { Command } from 'effect/cli';
import { optionalString } from '@montflow/version/cli';
import { CONFIG_FILE, LEGACY_FILES } from '../config/index.js';
import { dispatch } from '../dispatch.ts';
import { defineCommand, defineOutput } from '../modules/index.js';

const TestLive = NodeServices.layer;

/**
 * A stand-in `@montflow/skills` whose subcommands only record that they
 * ran, so the test observes exactly which packages dispatch imports.
 */
const makeSkillsOnly = () => {
  const attempted: Array<string> = [];
  const ran: Array<string> = [];

  const subcommand = (name: string) =>
    defineCommand(
      name,
      {
        description: name,
        output: defineOutput({}),
        config: { dir: optionalString('dir', 'Repository root.') },
      },
      () => Effect.sync(() => ran.push(name)),
    );

  const skills = {
    Cli: {
      makeCommand: () =>
        Command.make('skills').pipe(
          Command.withSubcommands([subcommand('verify'), subcommand('doctor'), subcommand('list')]),
        ),
    },
  };

  const importer = async (specifier: string) => {
    attempted.push(specifier);

    if (specifier === '@montflow/skills') return skills;

    throw Object.assign(new Error(`Cannot find package '${specifier}'`), {
      code: 'ERR_MODULE_NOT_FOUND',
    });
  };

  return { attempted, ran, importer };
};

/** A temp repo with each repo-relative file written. */
const repoWith = (files: Readonly<Record<string, string>>) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-config-warnings-' });

    for (const [file, text] of Object.entries(files)) {
      yield* fs.makeDirectory(path.dirname(path.join(root, file)), { recursive: true });
      yield* fs.writeFileString(path.join(root, file), text);
    }

    return root;
  });

/** Run `mf <args>` from `cwd` and collect what it printed to stderr and its exit code. */
const runFrom = (
  cwd: string,
  args: ReadonlyArray<string>,
  importer: ReturnType<typeof makeSkillsOnly>['importer'],
) =>
  Effect.gen(function* () {
    const stderr: Array<string> = [];
    const base = yield* Console.consoleWith((console) => Effect.succeed(console));

    const console: Console.Console = {
      ...base,
      error: (...parts) => {
        stderr.push(parts.map(String).join(' '));
      },
    };

    yield* dispatch(['--no-update-check', ...args], { cwd, importer }).pipe(
      Effect.provideService(Console.Console, console),
    );

    const exitCode = process.exitCode;
    process.exitCode = undefined;

    return { stderr: stderr.join('\n'), exitCode };
  });

/** Run `mf <args> --dir <root>` from `root`. */
const run = (
  root: string,
  args: ReadonlyArray<string>,
  importer: ReturnType<typeof makeSkillsOnly>['importer'],
) => runFrom(root, [...args, '--dir', root], importer);

Vitest.describe('dispatch config warnings', () => {
  Vitest.it.effect(
    'warns on verify and doctor about declared domains that are not installed, importing only the domain it runs',
    () =>
      Effect.gen(function* () {
        const { attempted, ran, importer } = makeSkillsOnly();

        const root = yield* repoWith({
          [CONFIG_FILE]: `{
            "prompts": {},
            "mode": { "roles": { "feature": [[{ "harness": "codex", "model": "gpt-5.5" }]] } },
            "worktree": { "copy": [".env"] }
          }`,
        });

        const verify = yield* run(root, ['skills', 'verify'], importer);

        Vitest.expect(verify.stderr.split('\n')).toEqual([
          'warning: config.json declares "prompts" but @montflow/prompts is not installed. Run: mf packages install prompts',
          'warning: config.json declares "mode" but @montflow/mode is not installed. Run: mf packages install mode',
          'warning: config.json declares "worktree" but @montflow/worktree is not installed. Run: mf packages install worktree',
        ]);

        Vitest.expect(verify.exitCode).toBeUndefined();
        Vitest.expect((yield* run(root, ['skills', 'doctor'], importer)).stderr).toBe(
          verify.stderr,
        );

        const list = yield* run(root, ['skills', 'list'], importer);

        Vitest.expect(list.stderr).toBe('');
        Vitest.expect(ran).toEqual(['verify', 'doctor', 'list']);
        Vitest.expect(new Set(attempted)).toEqual(new Set(['@montflow/skills']));
      }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('fails verify on a config.json the CLI cannot decode', () =>
    Effect.gen(function* () {
      const { ran, importer } = makeSkillsOnly();
      const root = yield* repoWith({ [CONFIG_FILE]: '{ "skills": { "pick": [] } }' });
      const verify = yield* run(root, ['skills', 'verify'], importer);

      Vitest.expect(verify.exitCode).toBe(1);
      Vitest.expect(verify.stderr).toContain(CONFIG_FILE);
      Vitest.expect(verify.stderr).toContain('["skills"]["pick"]');
      Vitest.expect(ran).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('refuses a repo still on montflow 0.x config before importing any domain', () =>
    Effect.gen(function* () {
      const { attempted, importer } = makeSkillsOnly();
      const root = yield* repoWith({ '.agents/@montflow/mode/workspace.json': '{ "version": 1 }' });

      for (const args of [
        ['skills', 'list'],
        ['setup', '--list'],
      ]) {
        const result = yield* run(root, args, importer);

        Vitest.expect(result.exitCode).toBe(1);
        Vitest.expect(result.stderr).toContain(LEGACY_FILES[0]);
        Vitest.expect(result.stderr).toContain('Upgrading to 1.0');
      }

      Vitest.expect(attempted).toEqual([]);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );

  Vitest.it.effect('reads the git root from a subdirectory run without --dir', () =>
    Effect.gen(function* () {
      const path = yield* Path.Path;
      const { importer } = makeSkillsOnly();
      const git = { '.git/HEAD': 'ref: refs/heads/main\n', 'src/index.ts': '' };
      const declared = yield* repoWith({ ...git, [CONFIG_FILE]: '{ "prompts": {} }' });

      const legacy = yield* repoWith({
        ...git,
        '.agents/@montflow/mode/workspace.json': '{ "version": 1 }',
      });

      const warned = yield* runFrom(path.join(declared, 'src'), ['skills', 'verify'], importer);

      Vitest.expect(warned.stderr).toContain(
        'warning: config.json declares "prompts" but @montflow/prompts is not installed.',
      );

      const refused = yield* runFrom(path.join(legacy, 'src'), ['skills', 'list'], importer);

      Vitest.expect(refused.exitCode).toBe(1);
      Vitest.expect(refused.stderr).toContain(LEGACY_FILES[0]);
    }).pipe(Effect.scoped, Effect.provide(TestLive)),
  );
});
