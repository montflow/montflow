#!/usr/bin/env bun
/**
 * Bundles the montflow OpenCode plugins into `.opencode/plugins/` as
 * self-contained `.js` files.
 *
 * OpenCode's plugin loader only provides `effect`, `effect/*`, and
 * `@opencode/plugin/*` to plugins; it blocks every other bare import
 * (`effect/dist/*` included) and does not follow bun's `.bun` symlinked
 * node_modules. A source shim under `.opencode/plugins/` re-exporting
 * `packages/<name>/src/*` therefore fails at load with
 * `Cannot load "effect/dist/Crypto.js"` or `Cannot find package`.
 *
 * Bundling each entry with `bun build` and NO `effect` external inlines
 * `effect` (root + every subpath) into one self-contained file whose only
 * imports are node builtins. That sidesteps the loader's `effect/dist/*`
 * block entirely: nothing in the bundle resolves `effect` at load time.
 */
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** Repo root, resolved from this script so the build works at any cwd. */
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Every package that ships OpenCode server/tui entries. */
const PLUGINS: ReadonlyArray<{ readonly package: string; readonly name: string }> = [
  { package: 'packages/mf-prompts', name: 'mf-prompts' },
  { package: 'packages/mf-profiles', name: 'mf-profiles' },
  { package: 'packages/mf-reviews', name: 'mf-reviews' },
  { package: 'packages/mf-skills', name: 'mf-skills' },
];

/** Entry faces each plugin package exports. */
const FACES = ['server', 'tui'] as const;

/**
 * Modules the loader provides that a bundle may still import bare. Kept out of
 * the bundle so the plugin is a thin wrapper over the host surface. Everything
 * else (effect, @opencode/schema, @effect/*, @montflow/*, handlebars) is
 * inlined so no other bare import can reach the loader.
 */
const EXTERNALS = ['@opencode/plugin', '@opencode/plugin/*'];

const build = async (entry: string, outfile: string): Promise<void> => {
  const result = await Bun.build({
    entrypoints: [entry],
    target: 'bun',
    format: 'esm',
    external: EXTERNALS,
    packages: 'bundle',
  });
  const error = result.logs.find((log) => log.level === 'error');
  if (error !== undefined) throw new Error(error.message);
  const output = result.outputs[0];
  if (output === undefined) throw new Error('build produced no output');
  // Bun 1.3.13 does not write `outfile` to disk, so read the emitted text and
  // write it to the plugin bundle path ourselves.
  await writeFile(outfile, await output.text());
};

for (const plugin of PLUGINS) {
  const dest = path.join(ROOT, '.opencode', 'plugins', plugin.name);
  await rm(dest, { recursive: true, force: true });
  await mkdir(dest, { recursive: true });
  for (const face of FACES) {
    const entry = path.join(ROOT, plugin.package, 'src', `${face}.ts`);
    const outfile = path.join(dest, `${face}.js`);
    try {
      await build(entry, outfile);
      console.log(`  ✓ ${plugin.name} (${face}) -> ${path.relative(ROOT, outfile)}`);
    } catch (cause) {
      console.error(
        `  ✗ ${plugin.name} (${face}): ${cause instanceof Error ? cause.message : String(cause)}`,
      );
      process.exitCode = 1;
    }
  }
  const pkg = { name: `@montflow/${plugin.name}`, type: 'module', private: true };
  await writeFile(path.join(dest, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`);
}

if (process.exitCode === undefined) console.log('\nPlugins bundled into .opencode/plugins/.');