#!/usr/bin/env bun
import { NodeServices } from '@effect/platform-node';
import { resolve } from 'node:path';
import { Effect } from 'effect';
import { generateEmbeddedPayload, loadManifest } from '@montflow/payload';
import raw from '../payload.json' with { type: 'json' };

const packageRoot = resolve(import.meta.dirname, '..');

const loaded = loadManifest(raw, '@montflow/mode');

if (!loaded.ok) throw new Error(loaded.problem);

const summary = await generateEmbeddedPayload({
    packageRoot,
    manifest: loaded.manifest,
    output: resolve(packageRoot, 'src', 'apps', 'doctor', 'embedded-payload.generated.ts'),
  }).pipe(Effect.provide(NodeServices.layer)).pipe(Effect.runPromise);

console.log(`embedded ${summary}`);
