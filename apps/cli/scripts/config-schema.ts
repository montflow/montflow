#!/usr/bin/env bun
/**
 * Write or check `apps/cli/config.schema.json`, the JSON Schema editors use for
 * `.agents/@montflow/config.json`. It is generated from the `Config` schema.
 *
 *   bun run scripts/config-schema.ts           write the file
 *   bun run scripts/config-schema.ts --check   exit 1 when the file is stale
 */
import { NodeServices } from '@effect/platform-node';
import { Effect, FileSystem, JsonSchema, Path, Schema } from 'effect';
import { Config } from '../src/config/index.js';

const document = Schema.toJsonSchemaDocument(Config, { onExcessProperty: 'error' });

const text = `${Schema.encodeSync(Schema.fromJsonString(Schema.Unknown, { space: 2 }))({
  $schema: JsonSchema.META_SCHEMA_URI_DRAFT_2020_12,
  title: 'montflow config',
  ...document.schema,
  $defs: document.definitions,
})}\n`;

const main = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const file = path.join(import.meta.dirname, '..', 'config.schema.json');

  if (!process.argv.includes('--check')) {
    yield* fs.writeFileString(file, text);

    return 0;
  }

  const current = (yield* fs.exists(file)) ? yield* fs.readFileString(file) : '';

  if (current === text) return 0;

  process.stderr.write('apps/cli/config.schema.json is stale. Run: bun run --cwd apps/cli config-schema\n');

  return 1;
});

process.exitCode = await main.pipe(Effect.provide(NodeServices.layer), Effect.runPromise);
