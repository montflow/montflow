#!/usr/bin/env bun
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Release guard: `@montflow/cli` and the seven domain packages must share one
 * version, stay in one changesets fixed group, be publishable to npm, and keep
 * their release-model note.
 *
 * Run from the repo root (`mf-release:check`) or with `--root <dir>`. Exits 1
 * with one line per drift so the failure names the file to fix.
 */

import { CHANGELOG_MARKER, CLIS, packageDir } from '../src/modules/release-guard/index.js';

const rootArg = process.argv.find((arg) => arg === '--root' || arg.startsWith('--root='));
const fail = (message: string): never => {
  console.error(message);
  process.exit(1);
};
const rootValue = (() => {
  if (rootArg === undefined) return process.cwd();
  if (rootArg.startsWith('--root=')) {
    const value = rootArg.slice('--root='.length);
    return value === '' ? fail('--root= needs a directory') : value;
  }
  const value = process.argv[process.argv.indexOf('--root') + 1];
  if (value === undefined || value.startsWith('-')) {
    return fail('--root needs a directory');
  }
  return value;
})();
const root = resolve(rootValue);

const failures: string[] = [];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const manifestPath = (name: string): string => join(root, packageDir(name), 'package.json');

const readJson = (file: string): Record<string, unknown> => {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
  } catch (cause) {
    failures.push(`cannot read ${file}: ${String(cause)}`);
    return {};
  }
};

const versions = new Map<string, string>();
for (const name of CLIS) {
  const manifest = readJson(manifestPath(name));
  if (manifest.name !== name) {
    failures.push(`${name}: package.json name is '${String(manifest.name)}'`);
  }
  const version = manifest.version;
  if (typeof version !== 'string') {
    failures.push(`${name}: package.json has no version string`);
    continue;
  }
  if (manifest.private !== false) {
    failures.push(`${name}: package.json must set "private": false (publishable package)`);
  }
  const publishConfig = isRecord(manifest.publishConfig) ? manifest.publishConfig : undefined;
  if (publishConfig?.access !== 'public') {
    failures.push(`${name}: package.json must set "publishConfig": { "access": "public" }`);
  }
  const scripts = isRecord(manifest.scripts) ? manifest.scripts : undefined;
  if (typeof scripts?.build !== 'string' || scripts.build.trim() === '') {
    failures.push(`${name}: package.json must define a non-empty scripts.build`);
  }
  if (!Array.isArray(manifest.files) || !manifest.files.includes('dist')) {
    failures.push(`${name}: package.json "files" must include "dist"`);
  }
  if (name === '@montflow/cli') {
    const bin = isRecord(manifest.bin) ? manifest.bin : undefined;
    if (bin?.mf !== './dist/mf.js') {
      failures.push(`${name}: package.json must set "bin": { "mf": "./dist/mf.js" }`);
    }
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

const config = readJson(join(root, '.changeset', 'config.json'));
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

const guidePath = join(root, 'guides', 'updating.md');
const guide = existsSync(guidePath) ? readFileSync(guidePath, 'utf8') : '';
if (guide === '') {
  failures.push('guides/updating.md is missing');
} else if (!/^## mf\s*$/m.test(guide)) {
  failures.push("guides/updating.md: no '## mf' heading for the notice anchor");
}

for (const name of CLIS) {
  const changelog = join(root, packageDir(name), 'CHANGELOG.md');
  if (!existsSync(changelog)) {
    failures.push(`${name}: CHANGELOG.md is missing`);
    continue;
  }
  if (!readFileSync(changelog, 'utf8').includes(CHANGELOG_MARKER)) {
    failures.push(`${name}: CHANGELOG.md does not state the release model`);
  }
}

if (failures.length > 0) {
  console.error(`release guard failed (${failures.length}):`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exitCode = 1;
} else {
  console.log(
    `release guard: ${CLIS.length} packages at ${[...distinct][0] ?? 'unknown'}, one fixed group, publishable`,
  );
}
