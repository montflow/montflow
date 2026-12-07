#!/usr/bin/env bun
/**
 * Fail on any `mf <domain> ...` command in a shipped artifact that does not
 * parse against the real command tree: an unknown subcommand, an unknown flag,
 * or a bad flag value.
 *
 *   bun run scripts/artifacts-check.ts --root <repo>
 *
 * Prints one line per stale command to stderr. Exits 1 on findings, 0 when
 * clean, 2 on bad usage. The extraction rule is at the top of
 * `src/artifacts/extract.ts`.
 */
import { NodeServices } from '@effect/platform-node';
import { Effect, Stdio } from 'effect';
import { checkArtifacts } from '../src/artifacts/check.ts';

const USAGE = 'usage: bun run scripts/artifacts-check.ts --root <repo>';

const main = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  const argv = yield* stdio.args;
  const flag = argv.indexOf('--root');
  const root = flag === -1 ? undefined : argv[flag + 1];

  if (root === undefined || root === '') {
    console.error(`error: --root is required\nfix: ${USAGE}`);

    return 2;
  }

  const result = yield* checkArtifacts(root);

  for (const finding of result.findings) {
    console.error(`${finding.file}:${finding.line}: ${finding.reason}\n  ${finding.command}`);
  }

  if (result.findings.length === 0) {
    console.log(`artifacts=${result.files} stale=0`);

    return 0;
  }

  console.error(
    `error: ${result.findings.length} stale mf command(s) in ${result.files} artifact files\nfix: run each command above with --help and update the artifact`,
  );

  return 1;
});

const code = await main.pipe(Effect.provide(NodeServices.layer), Effect.runPromise);

process.exitCode = code;
