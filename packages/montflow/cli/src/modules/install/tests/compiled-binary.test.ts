import { spawnSync } from 'node:child_process';
import * as Fs from 'node:fs';
import * as Os from 'node:os';
import * as NodePath from 'node:path';
import * as Vitest from '@effect/vitest';

/**
 * The built `mf` bundle must keep a working doctor for every payload-bearing
 * domain: running `apps/cli/dist/mf.js <domain> doctor` installs and re-checks
 * each domain's payload cleanly without any `not usable` diagnostics.
 */

const REPO_ROOT = NodePath.resolve(import.meta.dirname, '..', '..', '..', '..', '..', '..', '..');
const CLI_DIR = NodePath.join(REPO_ROOT, 'apps', 'cli');
const BUNDLE = NodePath.join(CLI_DIR, 'dist', 'mf.js');

const DOMAINS = ['skills', 'prompts', 'profiles', 'references', 'model-fallback', 'mode'] as const;

/** Run a command and return its status and combined output. */
const spawn = (command: string, args: ReadonlyArray<string>, cwd: string) => {
  const result = spawnSync(command, [...args], {
    cwd,
    encoding: 'utf8',
    // oxlint-disable-next-line montflow/no-process-env -- inherits runner PATH so `bun` resolves; disables update check.
    env: { ...process.env, MONTFLOW_NO_UPDATE_CHECK: '1', CI: 'true' },
  });
  return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
};

Vitest.describe('built mf bundle doctor', () => {
  Vitest.it(
    'every payload-bearing domain installs and re-checks its payload via apps/cli/dist/mf.js',
    () => {
      const build = spawn('bun', ['run', '--shell=bun', '--cwd', CLI_DIR, 'build'], REPO_ROOT);
      Vitest.expect(build.status, `apps/cli build: ${build.output}`).toBe(0);

      for (const domain of DOMAINS) {
        const root = Fs.mkdtempSync(NodePath.join(Os.tmpdir(), `mf-${domain}-doctor-`));
        try {
          const repair = spawn('bun', [BUNDLE, domain, 'doctor', '--dir', root], root);
          Vitest.expect(repair.status, `${domain} repair: ${repair.output}`).toBe(0);
          Vitest.expect(repair.output).not.toContain('not usable');

          const check = spawn('bun', [BUNDLE, domain, 'doctor', '--check', '--dir', root], root);
          Vitest.expect(check.status, `${domain} check: ${check.output}`).toBe(0);
          Vitest.expect(check.output).not.toContain('not usable');
        } finally {
          Fs.rmSync(root, { recursive: true, force: true });
        }
      }
    },
    180_000,
  );
});
