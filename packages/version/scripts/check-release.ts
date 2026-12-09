#!/usr/bin/env bun
import { NodeServices } from '@effect/platform-node';
import { Effect, Schema } from 'effect';
import { FileSystem } from 'effect/FileSystem';
import { Path } from 'effect/Path';

/**
 * Release guard: `@montflow/cli` and the seven domain packages must share one
 * version, stay in one changesets fixed group, be publishable to npm, and keep
 * their release-model note.
 *
 * Run from the repo root (`mf-release:check`) or with `--root <dir>`. Exits 1
 * with one line per drift so the failure names the file to fix.
 */

import { CHANGELOG_MARKER, CLIS, packageDir } from '../src/modules/release-guard/index.js';

class RootArgumentError extends Schema.TaggedError<RootArgumentError>()('RootArgumentError', {
  message: Schema.String,
}) {}

const JsonObject = Schema.Record(Schema.String, Schema.Unknown);

const decodeJsonObject = Schema.decodeUnknownEffect(Schema.fromJsonString(JsonObject));

const PublishConfig = Schema.Struct({ access: Schema.Literal('public') });

const Scripts = Schema.Struct({ build: Schema.String });

const Files = Schema.Array(Schema.String);

const Bin = Schema.Struct({ mf: Schema.Literal('./dist/mf.js') });

const rootValue = (argv: ReadonlyArray<string>): Effect.Effect<string, RootArgumentError> =>
  Effect.gen(function* () {
    const rootArg = argv.find((arg) => arg === '--root' || arg.startsWith('--root='));

    if (rootArg === undefined) return process.cwd();

    if (rootArg.startsWith('--root=')) {
      const value = rootArg.slice('--root='.length);

      if (value === '') {
        return yield* new RootArgumentError({ message: '--root= needs a directory' });
      }

      return value;
    }

    const value = argv[argv.indexOf('--root') + 1];

    if (value === undefined || value.startsWith('-')) {
      return yield* new RootArgumentError({ message: '--root needs a directory' });
    }

    return value;
  });

const failures: string[] = [];

const checkRelease = (root: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem;
    const path = yield* Path;

    const readJson = (file: string) =>
      fs.readFileString(file).pipe(
        Effect.flatMap(decodeJsonObject),
        Effect.match({
          onFailure: (cause): typeof JsonObject.Type => {
            failures.push(`cannot read ${file}: ${String(cause)}`);

            return {};
          },
          onSuccess: (manifest) => manifest,
        }),
      );

    const readTextIfExists = (file: string) =>
      Effect.gen(function* () {
        if (!(yield* fs.exists(file))) return '';

        return yield* fs.readFileString(file);
      });

    const manifestPath = (name: string): string => path.join(root, packageDir(name), 'package.json');

    const versions = new Map<string, string>();

    for (const name of CLIS) {
      const manifest = yield* readJson(manifestPath(name));

      if (manifest.name !== name) {
        failures.push(`${name}: package.json name is '${String(manifest.name)}'`);
      }

      const version = manifest.version;

      if (!Schema.is(Schema.String)(version)) {
        failures.push(`${name}: package.json has no version string`);
        continue;
      }

      if (manifest.private !== false) {
        failures.push(`${name}: package.json must set "private": false (publishable package)`);
      }

      if (!Schema.is(PublishConfig)(manifest.publishConfig)) {
        failures.push(`${name}: package.json must set "publishConfig": { "access": "public" }`);
      }

      if (!Schema.is(Scripts)(manifest.scripts) || manifest.scripts.build.trim() === '') {
        failures.push(`${name}: package.json must define a non-empty scripts.build`);
      }

      if (!Schema.is(Files)(manifest.files) || !manifest.files.includes('dist')) {
        failures.push(`${name}: package.json "files" must include "dist"`);
      }

      if (name === '@montflow/cli' && !Schema.is(Bin)(manifest.bin)) {
        failures.push(`${name}: package.json must set "bin": { "mf": "./dist/mf.js" }`);
      }

      versions.set(name, version);
    }

    const distinct = new Set(versions.values());

    if (distinct.size > 1) {
      failures.push(
        `the release-group versions disagree: ${[...versions.entries()]
          .map(([name, version]) => `${name}=${version}`)
          .join(', ')}`,
      );
    }

    const config = yield* readJson(path.join(root, '.changeset', 'config.json'));

    const fixedGroups = Array.isArray(config.fixed) ? config.fixed : [];

    if (fixedGroups.length !== 1 || !Array.isArray(fixedGroups[0])) {
      failures.push('.changeset/config.json: expected exactly one fixed group');
    }

    const fixed = Array.isArray(fixedGroups[0]) ? fixedGroups[0] : [];

    if (fixed.length !== CLIS.length) {
      failures.push(
        `.changeset/config.json: the fixed group must hold exactly the ${CLIS.length} release-group packages`,
      );
    }

    for (const name of CLIS) {
      if (!fixed.includes(name)) failures.push(`.changeset/config.json: fixed group is missing ${name}`);

      const ignored = Array.isArray(config.ignore) ? config.ignore : [];

      if (ignored.includes(name)) failures.push(`.changeset/config.json: ignore still lists ${name}`);
    }

    if (config.access !== 'public') {
      failures.push('.changeset/config.json: access must be "public"');
    }

    if (fixed.includes('@montflow/core')) {
      failures.push('.changeset/config.json: @montflow/core must not join the CLI fixed group');
    }

    const guide = yield* readTextIfExists(path.join(root, 'guides', 'updating.md'));

    if (guide === '') {
      failures.push('guides/updating.md is missing');
    } else if (!/^## mf\s*$/m.test(guide)) {
      failures.push("guides/updating.md: no '## mf' heading for the notice anchor");
    }

    for (const name of CLIS) {
      const changelog = path.join(root, packageDir(name), 'CHANGELOG.md');

      if (!(yield* fs.exists(changelog))) {
        failures.push(`${name}: CHANGELOG.md is missing`);
        continue;
      }

      if (!(yield* fs.readFileString(changelog)).includes(CHANGELOG_MARKER)) {
        failures.push(`${name}: CHANGELOG.md does not state the release model`);
      }
    }

    if (failures.length > 0) {
      console.error(`release guard failed (${failures.length}):`);

      for (const failure of failures) console.error(`  - ${failure}`);

      return 1;
    }

    console.log(
      `release guard: ${CLIS.length} packages at ${[...distinct][0] ?? 'unknown'}, one fixed group, publishable`,
    );

    return 0;
  });

const program = Effect.gen(function* () {
  const path = yield* Path;
  const rootDir = yield* rootValue(process.argv);

  return yield* checkRelease(path.resolve(rootDir));
}).pipe(
  Effect.catchTag('RootArgumentError', (error) =>
    Effect.sync(() => {
      console.error(error.message);

      return 1;
    }),
  ),
);

process.exitCode = await program.pipe(Effect.provide(NodeServices.layer), Effect.runPromise);
