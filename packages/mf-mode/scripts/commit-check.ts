#!/usr/bin/env bun
/**
 * Reject `Co-authored-by:` trailers in commit messages:
 *
 *   bun packages/mf-mode/scripts/commit-check.ts <message-file>      # commit-msg hook
 *   bun packages/mf-mode/scripts/commit-check.ts --range <base>..<head>  # CI
 *
 * Prints each offending line and the fix to stderr. Exits 1 on findings, 0
 * when clean, 2 on bad usage or a git failure. There is no opt-out.
 */
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { coAuthorLines, render } from '../src/modules/commit/commit.module.ts';

const USAGE =
  'usage: bun scripts/commit-check.ts <message-file>\n       bun scripts/commit-check.ts --range <base>..<head>';

const RULE = 'montflow takes no Co-authored-by trailers, and there is no opt-out.';

const fail = (message: string): never => {
  console.error(`${message}\n${USAGE}`);
  process.exit(2);
};

const args = (() => {
  try {
    return parseArgs({ options: { range: { type: 'string' } }, allowPositionals: true });
  } catch (error) {
    return fail(error instanceof Error ? error.message : String(error));
  }
})();

const range = args.values.range;

const file = args.positionals[0];

if ((range === undefined) === (file === undefined) || args.positionals.length > 1) {
  fail('give exactly one message file or one --range');
}

/** Hook mode: the one message file git passed to commit-msg. */
const checkFile = (path: string): number => {
  const message = (() => {
    try {
      return readFileSync(path, 'utf8');
    } catch (error) {
      return fail(error instanceof Error ? error.message : String(error));
    }
  })();

  const findings = coAuthorLines(message);

  if (findings.length === 0) return 0;
  console.error(render(path, findings));
  console.error(
    `\n${RULE} Delete the line above and commit again; git kept your message in ${path}, so \`git commit -e -F ${path}\` reopens it.`,
  );

  return 1;
};

/** CI mode: every commit in `<base>..<head>`, merge commits included. */
const checkRange = (spec: string): number => {
  const [base, head] = spec.split('..');

  if (
    base === undefined ||
    base === '' ||
    base.startsWith('-') ||
    head === undefined ||
    head === ''
  ) {
    fail(`--range must be <base>..<head>, got "${spec}"`);
  }

  // -z separates commits with NUL and %x00 splits sha from message; a commit
  // message cannot hold NUL, so the fields split safely.
  const log = Bun.spawnSync(['git', 'log', '-z', '--format=%h%x00%B', spec, '--'], {
    stdout: 'pipe',
    stderr: 'pipe',
  });

  if (log.exitCode !== 0) fail(`git log ${spec} failed: ${log.stderr.toString().trim()}`);
  const fields = log.stdout.toString().split('\0');
  let offenders = 0;

  for (let index = 0; index + 1 < fields.length; index += 2) {
    const sha = fields[index] ?? '';
    const findings = coAuthorLines(fields[index + 1] ?? '');

    if (findings.length === 0) continue;
    offenders += 1;
    console.error(render(sha, findings));
  }

  if (offenders === 0) return 0;
  console.error(
    `\n${RULE} Reword each commit above with \`git rebase -i ${base}\` (mark it reword, delete the line), then force-push the PR branch with \`git push --force-with-lease\`.`,
  );

  return 1;
};

process.exitCode = range === undefined ? checkFile(file ?? '') : checkRange(range);
