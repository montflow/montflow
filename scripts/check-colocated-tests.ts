#!/usr/bin/env bun
/**
 * Require module unit tests to live directly in their module's `tests/` folder.
 *
 *   bun run scripts/check-colocated-tests.ts [root]
 *
 * Ported from the oxlint rule `montflow/require-colocated-module-tests`, which
 * needed synchronous fs and so moved here. Scans `packages/*` and `tooling/*`
 * under `root` (default: this repository). Exits 1 with one line per misplaced
 * test, 0 otherwise.
 */
import { Effect, FileSystem, Path, PlatformError } from 'effect';
import { NodeServices } from '@effect/platform-node';

const SCAN_DIRECTORIES = ['packages', 'tooling'];

const hasModuleEntry = Effect.fn(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  if (path.basename(directory) === 'tests') return false;

  if (!(yield* fs.exists(directory))) return false;

  const files = yield* fs.readDirectory(directory);

  if (files.some((file) => file.endsWith('.module.ts'))) return true;

  if (
    files.some((file) => file.endsWith('.ts') && file !== 'index.ts' && !file.endsWith('.test.ts'))
  ) {
    return true;
  }

  if (!files.includes('index.ts')) return false;

  if (files.includes('tests')) return true;

  const indexSource = yield* fs.readFileString(path.resolve(directory, 'index.ts'));

  return /^(?:import|const|let|var|function|class|interface|type)\b/m.test(indexSource);
});

const findModuleDirectory = Effect.fn(function* (directory: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  let candidate = path.resolve(directory);

  while (true) {
    // A package root holds configs and entry points, never a module of its own.
    if (yield* fs.exists(path.resolve(candidate, 'package.json'))) return undefined;

    if (yield* hasModuleEntry(candidate)) return candidate;

    const parent = path.dirname(candidate);

    if (parent === candidate) return undefined;

    candidate = parent;
  }
});

const isEndToEndPath = (path: Path.Path, filename: string) => {
  const segments = filename.split(path.sep);

  return segments.includes('e2e') || filename.includes(`${path.sep}tooling${path.sep}oxlint${path.sep}`);
};

const findTestFiles = (directory: string): Effect.Effect<Array<string>, PlatformError.PlatformError, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const found: Array<string> = [];

    for (const entry of yield* fs.readDirectory(directory)) {
      if (entry === 'node_modules') continue;

      const entryPath = path.join(directory, entry);
      const info = yield* fs.stat(entryPath);

      if (info.type === 'Directory') {
        found.push(...(yield* findTestFiles(entryPath)));
      } else if (info.type === 'File' && entry.endsWith('.test.ts')) {
        found.push(entryPath);
      }
    }

    return found;
  });

const checkFile = Effect.fn(function* (root: string, filename: string) {
  const path = yield* Path.Path;

  if (isEndToEndPath(path, filename)) return undefined;

  const moduleDirectory = yield* findModuleDirectory(path.dirname(filename));

  if (moduleDirectory === undefined) return undefined;

  const testsDirectory = path.resolve(moduleDirectory, 'tests');

  if (path.dirname(filename) === testsDirectory) return undefined;

  const suggestion = path.relative(root, path.resolve(testsDirectory, path.basename(filename)));
  const module = path.relative(root, moduleDirectory);

  return `${path.relative(root, filename)}: Module unit tests must live directly in \`${module}/tests/\`. Move this file to \`${suggestion}\`.`;
});

const main = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const [argument] = process.argv.slice(2);
  const root = argument === undefined ? path.resolve(import.meta.dirname, '..') : path.resolve(argument);
  const violations: Array<string> = [];

  for (const scanDirectory of SCAN_DIRECTORIES) {
    const directory = path.join(root, scanDirectory);

    if (!(yield* fs.exists(directory))) continue;

    for (const filename of yield* findTestFiles(directory)) {
      const violation = yield* checkFile(root, filename);

      if (violation !== undefined) violations.push(violation);
    }
  }

  return violations;
});

const violations = await main.pipe(Effect.provide(NodeServices.layer), Effect.runPromise);

for (const violation of violations) console.error(violation);

process.exitCode = violations.length > 0 ? 1 : 0;
