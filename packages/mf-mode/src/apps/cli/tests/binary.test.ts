import { spawnSync } from 'node:child_process';
import * as Fs from 'node:fs';
import * as Os from 'node:os';
import * as NodePath from 'node:path';
import * as Vitest from '@effect/vitest';
import { makeCommand } from '../index.js';

/**
 * The real binary, spawned, and the text that tells agents to call it. Every
 * `mf mode <command>` a skill, playbook, profile, or wiki page names must be a
 * command this binary has, so an agent following the text never runs a verb
 * that does not exist.
 */

const MAIN = NodePath.resolve(import.meta.dirname, '../../../../../../apps/cli/src/main.ts');
const REPO = NodePath.resolve(import.meta.dirname, '../../../../../..');

const run = (args: ReadonlyArray<string>, env: Record<string, string> = {}) => {
  const result = spawnSync('bun', ['run', MAIN, 'mode', ...args], {
    encoding: 'utf8',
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
      XDG_CONFIG_HOME: NodePath.join(Os.tmpdir(), 'mf-mode-test-empty-xdg'),
      ...env,
    },
  });
  return { status: result.status, stdout: result.stdout };
};

/** Every Markdown file under a directory, recursively. */
const markdown = (dir: string): ReadonlyArray<string> =>
  Fs.existsSync(dir)
    ? Fs.readdirSync(dir, { recursive: true, encoding: 'utf8' })
        .filter((file) => file.endsWith('.md'))
        .map((file) => NodePath.join(dir, file))
    : [];

/** The text that tells agents (and people) to run `mf-mode`. */
const SOURCES = (): ReadonlyArray<string> => [
  ...Fs.readdirSync(NodePath.join(REPO, '.agents/skills'))
    .filter((name) => name === 'mf-mode' || name.startsWith('mf-mode-'))
    .flatMap((name) => markdown(NodePath.join(REPO, '.agents/skills', name))),
  ...markdown(NodePath.join(REPO, 'packages/mf-mode/playbooks')),
  ...markdown(NodePath.join(REPO, 'packages/mf-mode/principles')),
  ...markdown(NodePath.join(REPO, 'packages/mf-profiles/profiles')),
  NodePath.join(REPO, 'packages/mf-mode/PLAYBOOKS.md'),
  NodePath.join(REPO, 'README.md'),
  NodePath.join(REPO, 'packages/mf-mode/README.md'),
];

/** The markdown mf-mode ships to agents: its skills, playbooks, principles, and profiles. */
const SHIPPED_TEXT = (): ReadonlyArray<string> =>
  ['skills', 'playbooks', 'principles', 'profiles'].flatMap((dir) =>
    markdown(NodePath.join(REPO, 'packages/mf-mode', dir)),
  );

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
  Vitest.it(
    'has every command the COMMANDS list names',
    () => {
      for (const command of COMMANDS) {
        Vitest.expect(run([...command.split(' '), '--help']).status, command).toBe(0);
      }
    },
    120_000,
  );

  Vitest.it('every mf mode command named in shipped text exists', () => {
    const unknown: Array<string> = [];
    let found = 0;
    for (const file of SOURCES()) {
      if (NodePath.basename(file) === 'CHANGELOG.md') continue;
      const text = Fs.readFileSync(file, 'utf8');
      for (const match of text.matchAll(INVOCATION)) {
        found += 1;
        const [, first = '', second] = match;
        const ok =
          COMMANDS.includes(first) &&
          (second === undefined ||
            !COMMANDS.some((command) => command.startsWith(`${first} `)) ||
            COMMANDS.includes(`${first} ${second}`));
        if (!ok) unknown.push(`${NodePath.relative(REPO, file)}: ${match[0].replace(/^`/, '')}`);
      }
    }
    Vitest.expect(unknown).toEqual([]);
    Vitest.expect(found).toBeGreaterThan(0);
  });

  Vitest.it(
    'shipped text reads playbooks and principles through the CLI, never a store file',
    () => {
      const files = SHIPPED_TEXT();
      const offenders = files.flatMap((file) =>
        Fs.readFileSync(file, 'utf8')
          .split('\n')
          .flatMap((line, index) =>
            STORE_FILE.test(line)
              ? [`${NodePath.relative(REPO, file)}:${index + 1}: ${line.trim()}`]
              : [],
          ),
      );
      Vitest.expect(offenders).toStrictEqual([]);
      Vitest.expect(files.length).toBeGreaterThan(0);
    },
  );

  Vitest.it(
    'playbooks stay backend-agnostic and work-initiation playbooks require mf mode issue',
    () => {
      const playbookDir = NodePath.join(REPO, 'packages/mf-mode/playbooks');
      const files = markdown(playbookDir);
      const hardcoded = /\b(?:herdr|tmux|hc\s+run|gh\s+issue|linear\s+issue)\b/i;
      const offenders = files.flatMap((file) =>
        Fs.readFileSync(file, 'utf8')
          .split('\n')
          .flatMap((line, index) =>
            hardcoded.test(line)
              ? [`${NodePath.relative(REPO, file)}:${index + 1}: ${line.trim()}`]
              : [],
          ),
      );
      Vitest.expect(offenders).toStrictEqual([]);

      const issueIntake = Fs.readFileSync(
        NodePath.join(playbookDir, 'issue-intake', 'PLAYBOOK.md'),
        'utf8',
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
        const text = Fs.readFileSync(NodePath.join(playbookDir, name, 'PLAYBOOK.md'), 'utf8');
        Vitest.expect(text, name).toContain('issue-intake');
      }
    },
  );

  Vitest.it('verify covers roles and workspace in one run', () => {
    const root = Fs.mkdtempSync(NodePath.join(Os.tmpdir(), 'mf-mode-verify-'));
    try {
      Vitest.expect(run(['doctor', '--dir', root]).status).toBe(0);
      const ok = run(['verify', '--dir', root]);
      Vitest.expect(ok.status).toBe(0);
      Vitest.expect(ok.stdout).toMatch(/section=roles[\s\S]*section=workspace/);
    } finally {
      Fs.rmSync(root, { recursive: true, force: true });
    }
  });

  Vitest.it(
    'workspace and issue commands halt when unconfigured and resolve merged configs',
    () => {
      const root = Fs.mkdtempSync(NodePath.join(Os.tmpdir(), 'mf-mode-ws-bin-'));
      const xdg = Fs.mkdtempSync(NodePath.join(Os.tmpdir(), 'mf-mode-ws-xdg-'));
      try {
        const env = { XDG_CONFIG_HOME: xdg };
        const halted = run(['workspace', 'resolve', '--dir', root], env);
        Vitest.expect(halted.status).toBe(1);
        Vitest.expect(halted.stdout).toContain('HALT:');

        const globalConfig = NodePath.join(xdg, 'montflow/workspace.json');
        Fs.mkdirSync(NodePath.dirname(globalConfig), { recursive: true });
        Fs.writeFileSync(
          globalConfig,
          JSON.stringify({ version: 1, extends: ['herdr-tui', 'github'] }),
        );

        const resolvedWs = run(['workspace', 'resolve', '--dir', root], env);
        Vitest.expect(resolvedWs.status).toBe(0);
        Vitest.expect(resolvedWs.stdout).toContain('domain=workspace provider=herdr-tui');

        const badName = run(
          ['workspace', 'open', '--cwd', root, '--name', 'feat/demo', '--dry-run', '--dir', root],
          env,
        );
        Vitest.expect(badName.status).toBe(1);
        Vitest.expect(badName.stdout).toContain("Invalid workspace name 'feat/demo'");

        const dryOpen = run(
          ['workspace', 'open', '--cwd', root, '--name', '52/demo', '--dry-run', '--dir', root],
          env,
        );
        Vitest.expect(dryOpen.status).toBe(0);
        Vitest.expect(dryOpen.stdout).toContain('herdr workspace create');
        Vitest.expect(dryOpen.stdout).toContain('--label 52/demo');

        const dryIssue = run(
          ['issue', 'create', '--title', 'Test issue', '--dry-run', '--dir', root],
          env,
        );
        Vitest.expect(dryIssue.status).toBe(0);
        Vitest.expect(dryIssue.stdout).toContain('gh issue create');

        // Broken repo config causes `mf mode verify` to fail loudly in section=workspace.
        const repoConfig = NodePath.join(root, '.agents/@montflow/mode/workspace.json');
        Fs.mkdirSync(NodePath.dirname(repoConfig), { recursive: true });
        Fs.writeFileSync(repoConfig, JSON.stringify({ version: 1, extends: 'unknown-backend' }));
        Vitest.expect(run(['doctor', '--dir', root], env).status).toBe(0);
        const badVerify = run(['verify', '--dir', root], env);
        Vitest.expect(badVerify.status).toBe(1);
        Vitest.expect(badVerify.stdout).toContain("Unknown preset 'unknown-backend'");
      } finally {
        Fs.rmSync(root, { recursive: true, force: true });
        Fs.rmSync(xdg, { recursive: true, force: true });
      }
    },
  );

  Vitest.it('set, resolve, verify, and dispatch agree over one workspace', () => {
    const root = Fs.mkdtempSync(NodePath.join(Os.tmpdir(), 'mf-mode-bin-'));
    try {
      Vitest.expect(run(['roles', 'verify', '--dir', root]).status).toBe(0);
      Vitest.expect(
        run(['roles', 'set', 'feature', '--seat', 'codex:fable', '--dir', root]).status,
      ).toBe(1);
      Vitest.expect(
        run([
          'roles',
          'set',
          'feature',
          '--seat',
          'claude-code:opus:xhigh,codex:gpt-5.5:high',
          '--dir',
          root,
        ]).status,
      ).toBe(0);
      Vitest.expect(run(['roles', '--dir', root]).stdout).toContain(
        'feature: claude-code:opus:xhigh,codex:gpt-5.5:high',
      );

      Vitest.expect(run(['roles', 'resolve', 'feature', '--dir', root]).status).toBe(1);
      const fromCodex = run(['roles', 'resolve', 'feature', '--harness', 'codex', '--dir', root]);
      Vitest.expect(fromCodex.stdout).toMatch(/^seat=1 run=(dispatch|native|dropped) /m);

      const native = run(['roles', 'resolve', 'feature', '--dir', root], {
        MF_MODE_HARNESS: 'claude-code',
      });
      Vitest.expect(native.stdout).toContain(
        'seat=1 run=native harness=claude-code model=opus effort=xhigh',
      );

      Fs.writeFileSync(NodePath.join(root, 'brief.md'), 'Do it.\n');
      const refused = run(
        [
          'dispatch',
          'feature',
          '--brief',
          NodePath.join(root, 'brief.md'),
          '--profile',
          'none',
          '--dry-run',
          '--dir',
          root,
        ],
        { MF_MODE_HARNESS: 'claude-code' },
      );
      Vitest.expect(refused.status).toBe(1);
      Vitest.expect(refused.stdout).toContain('runs natively on claude-code');

      Vitest.expect(run(['roles', 'verify', '--dir', root]).stdout.trim()).toBe(
        'summary issues=0 warnings=0',
      );
    } finally {
      Fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
