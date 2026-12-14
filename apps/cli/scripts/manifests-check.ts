#!/usr/bin/env bun
/**
 * Fail when any package's `artifacts.json` disagrees with the package on disk.
 *
 *   bun run scripts/manifests-check.ts --root <repo>
 *
 * Prints one `package= path= problem= fix=` record per problem to stderr. Exits
 * 1 on findings, 0 when clean, 2 on bad usage. The rules are at the top of
 * `src/artifacts/manifests.ts`.
 */
import { NodeServices } from '@effect/platform-node';
import { Effect, Stdio } from 'effect';
import { checkManifests } from '../src/artifacts/manifests.ts';
import { failure, record } from '../src/modules/contract/index.js';

const USAGE = 'usage: bun run scripts/manifests-check.ts --root <repo>';

const main = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  const argv = yield* stdio.args;
  const flag = argv.indexOf('--root');
  const root = flag === -1 ? undefined : argv[flag + 1];

  if (root === undefined || root === '') {
    console.error(failure('--root is required', USAGE, false));

    return 2;
  }

  const result = yield* checkManifests(root);

  for (const finding of result.findings) {
    console.error(
      record([
        ['package', finding.package],
        ['path', finding.path],
        ['problem', finding.problem],
        ['fix', finding.fix],
      ]),
    );
  }

  if (result.findings.length === 0) {
    console.log(`manifests=${result.packages} problems=0`);

    return 0;
  }

  console.error(
    failure(
      `${result.findings.length} artifacts.json problem(s) across ${result.packages} manifests`,
      'apply the fix on each line above, then rerun bun run mf-manifests:check',
      false,
    ),
  );

  return 1;
});

const code = await main.pipe(Effect.provide(NodeServices.layer), Effect.runPromise);

process.exitCode = code;
