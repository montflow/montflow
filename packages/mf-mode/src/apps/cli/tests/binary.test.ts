import { NodeServices } from '@effect/platform-node';
import * as Vitest from '@effect/vitest';
import { CONFIG_FILE } from '@montflow/cli';
import { Effect, Path, Schema, Stream } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';
import { makeCommand } from '../index.js';

const toJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

/**
 * The real binary, spawned, and the text that tells agents to call it. Every
 * `mf mode <command>` a skill, playbook, profile, or wiki page names must be a
 * command this binary has, so an agent following the text never runs a verb
 * that does not exist.
 */

const REPO = Effect.fnUntraced(function* () {
  const path = yield* Path.Path;

  return path.resolve(import.meta.dirname, '../../../../../..');
});

/** Runs the real binary with the harness markers cleared, and captures its exit status, stdout, and stderr. */
const run = Effect.fnUntraced(function* (
  args: ReadonlyArray<string>,
  env: Record<string, string> = {},
) {
  const fs = yield* FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const repo = yield* REPO();
  const main = path.join(repo, 'apps/cli/src/main.ts');
  const xdg = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-mode-test-empty-xdg-' });

  const child = yield* spawner.spawn(
    ChildProcess.make('bun', ['run', main, 'mode', ...args], {
      extendEnv: true,
      env: {
        // oxlint-disable-next-line montflow/no-process-env -- the spawned binary needs the runner's PATH; harness markers are cleared so detection is deterministic.
        ...process.env,
        MONTFLOW_NO_UPDATE_CHECK: '1',
        CLAUDECODE: '',
        OPENCODE: '',
        CODEX_THREAD_ID: '',
        ANTIGRAVITY_AGENT: '',
        ANTIGRAVITY_CONVERSATION_ID: '',
        MF_MODE_HARNESS: '',
        MF_MODE_WORKSPACE_CONFIG: '',
        XDG_CONFIG_HOME: xdg,
        ...env,
      },
      stdin: 'ignore',
      stdout: 'pipe',
      stderr: 'pipe',
    }),
  );

  const [stdout, stderr, status] = yield* Effect.all(
    [
      child.stdout.pipe(Stream.decodeText(), Stream.mkString),
      child.stderr.pipe(Stream.decodeText(), Stream.mkString),
      child.exitCode,
    ],
    { concurrency: 'unbounded' },
  );

  return { status, stdout, stderr };
}, Effect.scoped);

/** Every Markdown file under a directory, recursively. */
const markdown = Effect.fnUntraced(function* (dir: string) {
  const fs = yield* FileSystem;
  const path = yield* Path.Path;

  if (!(yield* fs.exists(dir))) return [];

  return (yield* fs.readDirectory(dir, { recursive: true }))
    .filter((file) => file.endsWith('.md'))
    .map((file) => path.join(dir, file));
});

/** The text that tells agents (and people) to run `mf mode`. */
const SOURCES = Effect.fnUntraced(function* () {
  const fs = yield* FileSystem;
  const path = yield* Path.Path;
  const repo = yield* REPO();
  const skills = path.join(repo, '.agents/skills');

  const names = (yield* fs.readDirectory(skills)).filter(
    (name) => name === 'mf-mode' || name.startsWith('mf-mode-'),
  );

  const files: Array<string> = [];

  for (const name of names) {
    files.push(...(yield* markdown(path.join(skills, name))));
  }

  files.push(...(yield* markdown(path.join(repo, 'packages/mf-mode/playbooks'))));
  files.push(...(yield* markdown(path.join(repo, 'packages/mf-mode/principles'))));
  files.push(...(yield* markdown(path.join(repo, 'packages/mf-profiles/profiles'))));
  files.push(
    path.join(repo, 'packages/mf-mode/PLAYBOOKS.md'),
    path.join(repo, 'README.md'),
    path.join(repo, 'packages/mf-mode/README.md'),
  );

  return files;
});

/** The markdown mf-mode ships to agents: its skills, playbooks, principles, and profiles. */
const SHIPPED_TEXT = Effect.fnUntraced(function* () {
  const path = yield* Path.Path;
  const repo = yield* REPO();
  const files: Array<string> = [];

  for (const dir of ['skills', 'playbooks', 'principles', 'profiles']) {
    files.push(...(yield* markdown(path.join(repo, 'packages/mf-mode', dir))));
  }

  return files;
});

/** A path into the playbook or principle store, which agents must read through the CLI. */
const STORE_FILE = /@montflow\/(?:playbooks|principles)\/|\/(?:PLAYBOOK|PRINCIPLE)\.md\b/;

/** `mf mode <word> [<word>]` in inline code or on a `$ ` command line. */
const INVOCATION = /(?:`|^\$ )mf mode ([a-z][a-z-]*)(?: ([a-z][a-z-]*))?/gm;

type CommandNode = Pick<ReturnType<typeof makeCommand>, 'subcommands'>;

const commandPaths = (command: CommandNode, parent: string): ReadonlyArray<string> =>
  command.subcommands.flatMap(({ commands }) =>
    commands.flatMap((child) => {
      const name = parent === '' ? child.name : `${parent} ${child.name}`;

      return [name, ...commandPaths(child, name)];
    }),
  );

const COMMANDS = commandPaths(makeCommand(), '');

Vitest.describe('mf mode through the CLI', () => {
  // One spawn per command path; on a loaded CI runner each `bun run` takes a few seconds.
  Vitest.it.effect(
    'has every command the COMMANDS list names',
    () =>
      Effect.gen(function* () {
        for (const command of COMMANDS) {
          Vitest.expect((yield* run([...command.split(' '), '--help'])).status, command).toBe(0);
        }
      }).pipe(Effect.provide(NodeServices.layer)),
    120_000,
  );

  Vitest.it.effect('every mf mode command named in shipped text exists', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const repo = yield* REPO();
      const unknown: Array<string> = [];
      let found = 0;

      for (const file of yield* SOURCES()) {
        const text = yield* fs.readFileString(file);

        for (const match of text.matchAll(INVOCATION)) {
          found += 1;
          const [, first = '', second] = match;

          const ok =
            COMMANDS.includes(first) &&
            (second === undefined ||
              !COMMANDS.some((command) => command.startsWith(`${first} `)) ||
              COMMANDS.includes(`${first} ${second}`));

          if (!ok) unknown.push(`${path.relative(repo, file)}: ${match[0].replace(/^`/, '')}`);
        }
      }

      Vitest.expect(unknown).toEqual([]);
      Vitest.expect(found).toBeGreaterThan(0);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect(
    'shipped text reads playbooks and principles through the CLI, never a store file',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        const repo = yield* REPO();
        const files = yield* SHIPPED_TEXT();
        const offenders: Array<string> = [];

        for (const file of files) {
          const text = yield* fs.readFileString(file);

          text.split('\n').forEach((line, index) => {
            if (STORE_FILE.test(line)) {
              offenders.push(`${path.relative(repo, file)}:${index + 1}: ${line.trim()}`);
            }
          });
        }

        Vitest.expect(offenders).toStrictEqual([]);
        Vitest.expect(files.length).toBeGreaterThan(0);
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect(
    'playbooks stay backend-agnostic and work-initiation playbooks require mf mode issue',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        const repo = yield* REPO();
        const playbookDir = path.join(repo, 'packages/mf-mode/playbooks');
        const files = yield* markdown(playbookDir);
        const hardcoded = /\b(?:herdr|tmux|hc\s+run|gh\s+issue|linear\s+issue)\b/i;
        const offenders: Array<string> = [];

        for (const file of files) {
          const text = yield* fs.readFileString(file);

          text.split('\n').forEach((line, index) => {
            if (hardcoded.test(line)) {
              offenders.push(`${path.relative(repo, file)}:${index + 1}: ${line.trim()}`);
            }
          });
        }

        Vitest.expect(offenders).toStrictEqual([]);

        const issueIntake = yield* fs.readFileString(
          path.join(playbookDir, 'issue-intake', 'PLAYBOOK.md'),
        );

        Vitest.expect(issueIntake, 'issue-intake').toContain('mf mode issue create');
        Vitest.expect(issueIntake, 'issue-intake').toContain('mf mode issue view');

        const workInitiation = [
          'feature',
          'bug-fix',
          'refactoring',
          'perf-issue',
          'hillclimb',
          'visual-parity',
        ];

        for (const name of workInitiation) {
          const text = yield* fs.readFileString(path.join(playbookDir, name, 'PLAYBOOK.md'));
          Vitest.expect(text, name).toContain('issue-intake');
        }
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('verify covers roles and workspace in one run', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-mode-verify-' });

      Vitest.expect((yield* run(['doctor', '--dir', root])).status).toBe(0);
      const ok = yield* run(['verify', '--dir', root]);
      Vitest.expect(ok.status).toBe(0);
      Vitest.expect(ok.stdout).toMatch(/section=roles[\s\S]*section=workspace/);
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect(
    'workspace and issue commands halt when unconfigured and resolve merged configs',
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem;
        const path = yield* Path.Path;
        const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-mode-ws-bin-' });
        const xdg = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-mode-ws-xdg-' });

        const env = { XDG_CONFIG_HOME: xdg };
        const halted = yield* run(['workspace', 'resolve', '--dir', root], env);
        Vitest.expect(halted.status).toBe(1);
        Vitest.expect(halted.stderr).toContain('HALT:');

        const globalConfig = path.join(xdg, 'montflow/workspace.json');
        yield* fs.makeDirectory(path.dirname(globalConfig), { recursive: true });
        yield* fs.writeFileString(
          globalConfig,
          toJson({ version: 1, extends: ['herdr-tui', 'github'] }),
        );

        const resolvedWs = yield* run(['workspace', 'resolve', '--dir', root], env);
        Vitest.expect(resolvedWs.status).toBe(0);
        Vitest.expect(resolvedWs.stdout).toContain('domain=workspace provider=herdr-tui');

        const badName = yield* run(
          ['workspace', 'open', '--cwd', root, '--name', 'feat/demo', '--dry-run', '--dir', root],
          env,
        );

        Vitest.expect(badName.status).toBe(1);
        Vitest.expect(badName.stderr).toContain("Invalid workspace name 'feat/demo'");

        const dryOpen = yield* run(
          ['workspace', 'open', '--cwd', root, '--name', '52/demo', '--dry-run', '--dir', root],
          env,
        );

        Vitest.expect(dryOpen.status).toBe(0);
        Vitest.expect(dryOpen.stdout).toContain('herdr workspace create');
        Vitest.expect(dryOpen.stdout).toContain('--label 52/demo');

        const dryIssue = yield* run(
          ['issue', 'create', '--title', 'Test issue', '--dry-run', '--dir', root],
          env,
        );

        Vitest.expect(dryIssue.status).toBe(0);
        Vitest.expect(dryIssue.stdout).toContain('gh issue create');

        // Broken repo config causes `mf mode verify` to fail loudly in section=workspace.
        const repoConfig = path.join(root, CONFIG_FILE);
        yield* fs.makeDirectory(path.dirname(repoConfig), { recursive: true });
        yield* fs.writeFileString(
          repoConfig,
          toJson({ mode: { workspace: { extends: 'unknown-backend' } } }),
        );
        Vitest.expect((yield* run(['doctor', '--dir', root], env)).status).toBe(0);
        const badVerify = yield* run(['verify', '--dir', root], env);
        Vitest.expect(badVerify.status).toBe(1);
        Vitest.expect(badVerify.stdout).toContain("Unknown preset 'unknown-backend'");
      }).pipe(Effect.provide(NodeServices.layer)),
  );

  Vitest.it.effect('set, resolve, verify, and dispatch agree over one workspace', () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem;
      const path = yield* Path.Path;
      const root = yield* fs.makeTempDirectoryScoped({ prefix: 'mf-mode-bin-' });

      Vitest.expect((yield* run(['roles', 'verify', '--dir', root])).status).toBe(0);
      Vitest.expect(
        (yield* run(['roles', 'set', 'feature', '--seat', 'codex:fable', '--dir', root])).status,
      ).toBe(1);
      Vitest.expect(
        (yield* run([
          'roles',
          'set',
          'feature',
          '--seat',
          'claude-code:opus:xhigh,codex:gpt-5.5:high',
          '--dir',
          root,
        ])).status,
      ).toBe(0);
      Vitest.expect((yield* run(['roles', '--dir', root])).stdout).toContain(
        'role=feature seats=claude-code:opus:xhigh,codex:gpt-5.5:high',
      );

      Vitest.expect((yield* run(['roles', 'resolve', 'feature', '--dir', root])).status).toBe(1);

      const fromCodex = yield* run([
        'roles',
        'resolve',
        'feature',
        '--harness',
        'codex',
        '--dir',
        root,
      ]);

      Vitest.expect(fromCodex.stdout).toMatch(/ seat=1 run=(dispatch|native|dropped) /);

      const native = yield* run(['roles', 'resolve', 'feature', '--dir', root], {
        MF_MODE_HARNESS: 'claude-code',
      });

      Vitest.expect(native.stdout).toContain(
        'seat=1 run=native harness=claude-code model=opus effort=xhigh',
      );

      yield* fs.writeFileString(path.join(root, 'brief.md'), 'Do it.\n');

      const refused = yield* run(
        [
          'dispatch',
          'feature',
          '--brief',
          path.join(root, 'brief.md'),
          '--profile',
          'none',
          '--dry-run',
          '--dir',
          root,
        ],
        { MF_MODE_HARNESS: 'claude-code' },
      );

      Vitest.expect(refused.status).toBe(1);
      Vitest.expect(refused.stderr).toContain('runs natively on claude-code');

      Vitest.expect((yield* run(['roles', 'verify', '--dir', root])).stdout.trim()).toMatch(
        /^level=ok path=\S+ message="no issues" fix=""$/,
      );
    }).pipe(Effect.provide(NodeServices.layer)),
  );
});
