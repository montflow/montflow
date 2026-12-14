#!/usr/bin/env bun
/**
 * Fail when an artifact left a package's `artifacts.json` without a `retired`
 * tombstone, when a released tombstone changed, or when a new tombstone's hash
 * is not the hash of the copy the last release shipped.
 *
 *   bun run scripts/retired-check.ts --root <repo>
 *
 * Compares each manifest with its package's newest release tag reachable from
 * HEAD, so it needs the tags (`git fetch --tags`). Prints one finding per
 * broken rule to stderr. Exits 1 on findings, 0 when clean, 2 on bad usage.
 */
import { NodeServices } from '@effect/platform-node';
import { Effect, Stdio } from 'effect';
import { checkRetired } from '../src/artifacts/retired.ts';

const USAGE = 'usage: bun run scripts/retired-check.ts --root <repo>';

const main = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  const argv = yield* stdio.args;
  const flag = argv.indexOf('--root');
  const root = flag === -1 ? undefined : argv[flag + 1];

  if (root === undefined || root === '') {
    console.error(`error: --root is required\nfix: ${USAGE}`);

    return 2;
  }

  const result = yield* checkRetired(root);

  for (const note of result.notes) console.log(`note: ${note}`);

  for (const finding of result.findings) console.error(finding);

  if (result.findings.length === 0) {
    console.log(`retired: manifests=${result.compared} problems=0`);

    return 0;
  }

  console.error(
    `error: ${result.findings.length} retired problem(s) against the last release tags\nfix: apply the change each line above names to that artifacts.json`,
  );

  return 1;
});

const code = await main.pipe(Effect.provide(NodeServices.layer), Effect.runPromise);

process.exitCode = code;
