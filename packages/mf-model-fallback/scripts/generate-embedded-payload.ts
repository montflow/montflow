#!/usr/bin/env bun
import { NodeServices } from '@effect/platform-node';
import { Effect } from 'effect';
import { Path } from 'effect/Path';
import { generateEmbeddedPayload, loadManifest } from '@montflow/payload';
import raw from '../payload.json' with { type: 'json' };

const loaded = loadManifest(raw, '@montflow/model-fallback');

if (!loaded.ok) throw new Error(loaded.problem);

const summary = await Effect.gen(function* () {
  const path = yield* Path;
  const packageRoot = path.resolve(import.meta.dirname, '..');

  return yield* generateEmbeddedPayload({
    packageRoot,
    manifest: loaded.manifest,
    output: path.resolve(packageRoot, 'src', 'apps', 'doctor', 'embedded-payload.generated.ts'),
  });
}).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);

console.log(`embedded ${summary}`);
