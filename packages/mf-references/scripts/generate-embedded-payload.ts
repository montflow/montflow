#!/usr/bin/env bun
import { NodeServices } from '@effect/platform-node';
import { Effect } from 'effect';
import { Path } from 'effect/Path';
import { EMBEDDED_PAYLOAD_PATH, generateEmbeddedPayload, loadManifest } from '@montflow/cli';
import raw from '../artifacts.json' with { type: 'json' };

const loaded = loadManifest(raw, '@montflow/references');

if (!loaded.ok) throw new Error(loaded.problem);

const summary = await Effect.gen(function* () {
  const path = yield* Path;
  const packageRoot = path.resolve(import.meta.dirname, '..');

  return yield* generateEmbeddedPayload({
    packageRoot,
    manifest: loaded.manifest,
    output: path.resolve(packageRoot, EMBEDDED_PAYLOAD_PATH),
  });
}).pipe(Effect.provide(NodeServices.layer), Effect.runPromise);

console.log(`embedded ${summary}`);
