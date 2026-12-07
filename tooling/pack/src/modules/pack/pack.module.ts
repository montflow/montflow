import { Effect, FileSystem, Path, Schema, Stream } from 'effect';
import { ChildProcess, ChildProcessSpawner } from 'effect/process';

import type { Manifest, Workspace, WorkspacePackage } from '../workspace/index.js';
import { hasPluginFace } from '../workspace/index.js';

/**
 * Node builtin module names, bare (no `node:` prefix), sorted. Static so the
 * pack run does not depend on the runtime's `node:module` export.
 */
const NODE_BUILTINS: ReadonlySet<string> = new Set([
  '_http_agent',
  '_http_client',
  '_http_common',
  '_http_incoming',
  '_http_outgoing',
  '_http_server',
  '_stream_duplex',
  '_stream_passthrough',
  '_stream_readable',
  '_stream_transform',
  '_stream_wrap',
  '_stream_writable',
  '_tls_common',
  '_tls_wrap',
  'assert',
  'assert/strict',
  'async_hooks',
  'buffer',
  'child_process',
  'cluster',
  'console',
  'constants',
  'crypto',
  'dgram',
  'diagnostics_channel',
  'dns',
  'dns/promises',
  'domain',
  'events',
  'fs',
  'fs/promises',
  'http',
  'http2',
  'https',
  'inspector',
  'inspector/promises',
  'module',
  'net',
  'os',
  'path',
  'path/posix',
  'path/win32',
  'perf_hooks',
  'process',
  'punycode',
  'querystring',
  'readline',
  'readline/promises',
  'repl',
  'stream',
  'stream/consumers',
  'stream/promises',
  'stream/web',
  'string_decoder',
  'sys',
  'timers',
  'timers/promises',
  'tls',
  'trace_events',
  'tty',
  'url',
  'util',
  'util/types',
  'v8',
  'vm',
  'wasi',
  'worker_threads',
  'zlib',
]);

/** True for an import the bundler left external (not relative and not a builtin). */
export const isExternalImport = (specifier: string): boolean =>
  !specifier.startsWith('.') &&
  !specifier.startsWith('/') &&
  !specifier.startsWith('node:') &&
  !NODE_BUILTINS.has(specifier);

/** The package a bare specifier resolves to (`@opencode/schema/agent` → `@opencode/schema`). */
const packageOf = (specifier: string): string => {
  const parts = specifier.split('/');

  return specifier.startsWith('@') ? parts.slice(0, 2).join('/') : (parts[0] ?? specifier);
};

/** Top-level static imports/exports of one emitted bundle. */
export const importsOf = (source: string): readonly string[] =>
  [
    ...source.matchAll(/^(?:import|export)\b[^\n]*?\bfrom\s*"([^"]+)"/gmu),
    ...source.matchAll(/^import\s*"([^"]+)"/gmu),
  ].map((match) => match[1] ?? '');

/** The published-shape manifest a Git-URL install reads instead of the source one. */
export interface PublishedManifest {
  readonly name: string;
  readonly version: string;
  readonly private: boolean;
  readonly type: 'module';
  readonly exports: Readonly<Record<string, string>>;
  readonly files: readonly string[];
  readonly dependencies: Readonly<Record<string, string>>;
  /** Host singletons the artifact imports but does not bundle. */
  readonly peerDependencies: Readonly<Record<string, string>>;
}

/**
 * Build the artifact manifest: source exports mapped to their bundles, the
 * declared runtime dependencies, and the host externals the emitted bundles
 * actually import. A host external the artifact imports must be declared or a
 * Git install outside the host tree cannot resolve it.
 * @param manifest - source package manifest
 * @param bundles - subpath → emitted file
 * @param externals - external import specifiers found in the emitted bundles
 */
export const publishedManifest = (
  manifest: Manifest,
  bundles: ReadonlyMap<string, string>,
  externals: readonly string[] = [],
): PublishedManifest => {
  const exports = Object.fromEntries([
    ['./package.json', './package.json'],
    ...[...bundles].map(([subpath, file]) => [subpath, `./${file}`]),
  ]);

  const dependencies = Object.fromEntries(
    (['dependencies', 'peerDependencies'] as const)
      .flatMap((field) => Object.entries(manifest[field] ?? {}))
      .filter(([dependency]) => !dependency.startsWith('@montflow/')),
  );

  const peerDependencies = Object.fromEntries(
    [...new Set(externals.map((specifier) => packageOf(specifier)))].flatMap((dependency) =>
      dependency in dependencies ? [] : [[dependency, '*'] as const],
    ),
  );

  return {
    name: manifest.name,
    version: manifest.version ?? '0.0.0',
    private: true,
    type: 'module',
    exports,
    files: ['*.js', 'package.json'],
    dependencies,
    peerDependencies,
  };
};

/** A generated artifact and the manifest it ships. */
export interface Artifact {
  readonly package: WorkspacePackage;
  readonly dir: string;
  readonly manifest: PublishedManifest;
  readonly bundles: readonly { readonly specifier: string; readonly file: string }[];
}

const bundleName = (target: string, path: Path.Path): string => {
  const base = path.basename(target);
  const stem = base.replace(/\.(?:ts|tsx|js|mjs)$/u, '');

  return `${stem}.js`;
};

/** Run `bun build` for one plugin and fail with its stderr when it fails. */
const build = (label: string, args: readonly string[], cwd: string) =>
  Effect.gen(function* () {
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;

    const handle = yield* spawner.spawn(
      ChildProcess.make('bun', args, { cwd, stdin: 'ignore', stdout: 'ignore', stderr: 'pipe' }),
    );

    const [code, stderr] = yield* Effect.all(
      [handle.exitCode, handle.stderr.pipe(Stream.decodeText(), Stream.mkString)],
      { concurrency: 'unbounded' },
    );

    if (code !== 0) {
      return yield* Effect.fail(new Error(stderr.trim() || `bun build exited with code ${code}`));
    }
  }).pipe(
    Effect.scoped,
    Effect.mapError((error) => new Error(`packing ${label} failed: ${error.message}`)),
  );

/** Bundle one plugin's export entries into a published-shape artifact. */
export const packPlugin = (workspace: Workspace, entry: WorkspacePackage, outRoot: string) =>
  Effect.gen(function* () {
    if (!hasPluginFace(entry.manifest)) {
      return yield* Effect.fail(new Error(`${entry.manifest.name} exposes no plugin face`));
    }

    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const dir = path.join(outRoot, entry.manifest.name.replace('/', '__'));
    yield* fs.remove(dir, { recursive: true, force: true });
    yield* fs.makeDirectory(dir, { recursive: true });

    const bundles = Object.entries(entry.manifest.exports ?? {})
      .filter(([subpath]) => subpath !== './package.json')
      .map(([subpath, target]) => ({ subpath, file: bundleName(target, path), target }));

    yield* build(
      entry.manifest.name,
      [
        'build',
        ...bundles.map((bundle) => bundle.target),
        '--target=node',
        '--format=esm',
        '--external',
        '@opencode/*',
        '--external',
        'effect',
        '--external',
        'effect/*',
        '--external',
        '@opentui/*',
        '--external',
        'solid-js',
        '--external',
        'solid-js/*',
        '--outdir',
        dir,
      ],
      path.join(workspace.root, entry.dir),
    );

    const sources = yield* Effect.forEach(bundles, (bundle) =>
      fs.readFileString(path.join(dir, bundle.file)),
    );

    const externals = sources.flatMap((source) =>
      importsOf(source).filter((specifier) => isExternalImport(specifier)),
    );

    const manifest = publishedManifest(
      entry.manifest,
      new Map(bundles.map((bundle) => [bundle.subpath, bundle.file])),
      externals,
    );

    yield* fs.writeFileString(
      path.join(dir, 'package.json'),
      `${Schema.encodeSync(Schema.fromJsonString(Schema.Unknown, { space: 2 }))(manifest)}\n`,
    );

    const artifact: Artifact = {
      package: entry,
      dir,
      manifest,
      bundles: bundles.map((bundle) => ({ specifier: bundle.subpath, file: bundle.file })),
    };

    return artifact;
  });
