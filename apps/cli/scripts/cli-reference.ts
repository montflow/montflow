#!/usr/bin/env bun
/**
 * Write or check `packages/mf-<domain>/CLI.md` for every domain and
 * `apps/cli/CLI.md` for the core commands. Each file is generated from the
 * real command tree.
 *
 *   bun run scripts/cli-reference.ts                 write every CLI.md
 *   bun run scripts/cli-reference.ts --check         exit 1 and list each stale file
 *   bun run scripts/cli-reference.ts --root <repo>   repo root (default: this checkout)
 *
 * Exits 0 when clean, 1 on stale or unwritable files, 2 on bad usage.
 */
import { NodeServices } from '@effect/platform-node';
import { Effect, Path } from 'effect';
import { domainCommands } from '../src/artifacts/check.ts';
import { coreCommand } from '../src/dispatch.ts';
import { run } from '../src/reference/reference.ts';

const main = Effect.gen(function* () {
  const path = yield* Path.Path;
  const repoRoot = yield* path.fromFileUrl(new URL('../../../', import.meta.url));

  const result = yield* run(process.argv.slice(2), {
    root: repoRoot,
    commands: domainCommands(),
    core: coreCommand(),
  });

  process.stdout.write(result.stdout);
  process.stderr.write(result.stderr);

  return result.exitCode;
});

process.exitCode = await main.pipe(Effect.provide(NodeServices.layer), Effect.runPromise);
