import { existsSync } from 'node:fs';
import { chmod, cp, mkdir, rm } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { rolldown } from 'rolldown';
import { dts } from 'rolldown-plugin-dts';
import { CLIS, packageDir } from '../packages/version/src/modules/release-guard/release-guard.module.ts';

interface Manifest {
  readonly name: string;
  readonly version: string;
  readonly files: ReadonlyArray<string>;
  readonly bin?: Readonly<Record<string, string>>;
  readonly exports: Readonly<
    Record<string, string | { readonly types: string; readonly import: string }>
  >;
  readonly publishConfig: { readonly access: string; readonly directory: string };
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly peerDependencies?: Readonly<Record<string, string>>;
  readonly devDependencies?: unknown;
  readonly scripts?: unknown;
}

const root = join(import.meta.dirname, '..');
const packages = await Promise.all(
  CLIS.map(async (name) => {
    const directory = join(root, packageDir(name));
    const manifest: Manifest = await Bun.file(join(directory, 'package.json')).json();
    return { directory, manifest };
  }),
);
const opencodeManifest: Manifest = await Bun.file(
  join(root, 'packages/opencode/package.json'),
).json();
const versions = new Map(packages.map(({ manifest }) => [manifest.name, manifest.version]));

for (const { directory, manifest } of packages) {
  const stage = join(directory, manifest.publishConfig.directory);
  const dependencies: Record<string, string> = {};
  for (const [name, range] of Object.entries(manifest.dependencies ?? {})) {
    // The workspace pins platform-node's transitive dependencies. Bundle the
    // adapter so consumers use the same versions without needing our overrides.
    if (name === '@effect/platform-node') continue;
    if (range === 'workspace:*') {
      const version = versions.get(name);
      if (version !== undefined) dependencies[name] = version;
    } else {
      if (range.startsWith('workspace:')) {
        throw new Error(`${manifest.name} has an unsupported workspace range for ${name}: ${range}`);
      }
      dependencies[name] = range;
    }
  }

  // The bundled adapter exposes OpenCode types as part of the plugin subpaths.
  if (manifest.dependencies?.['@montflow/opencode'] !== undefined) {
    dependencies['@types/json-schema'] = '^7.0.15';
    for (const name of ['@opencode/plugin', '@opencode/schema']) {
      const range = opencodeManifest.dependencies?.[name];
      if (range === undefined) throw new Error(`Missing OpenCode dependency ${name}`);
      dependencies[name] = range;
    }
  }

  // Keep public dependencies shared across the CLI and its domains. Bundle the
  // private workspace helpers so consumers never have to fetch them from npm.
  const external = Object.keys({ ...dependencies, ...manifest.peerDependencies }).flatMap((name) => [
    name,
    `${name}/*`,
  ]);
  const declarationExternal = [...Object.keys(dependencies), ...Object.keys(manifest.peerDependencies ?? {}), '@effect/platform-node'];
  const bin = manifest.bin?.mf?.replace(/^\.\//, '');
  const exports: Record<string, string | { types: string; import: string; default: string }> = {};
  const entries = new Map<string, string>();
  const declarationEntries: Record<string, string> = {};
  for (const [name, entry] of Object.entries(manifest.exports)) {
    if (name === './package.json') {
      exports[name] = './package.json';
      continue;
    }
    const source = typeof entry === 'string' ? entry : entry.types;
    // A string export is named by its subpath: `.` -> index.js, `./testing` -> testing.js.
    const output =
      typeof entry === 'string'
        ? `./dist/${name === '.' ? 'index' : basename(name)}.js`
        : entry.import;
    const entryName = basename(output, '.js');
    exports[name] = { types: `./dist/${entryName}.d.ts`, import: output, default: output };
    declarationEntries[entryName] = join(directory, source);
    entries.set(source, output);
  }
  if (bin !== undefined) entries.set('./src/main.ts', bin);

  await rm(stage, { recursive: true, force: true });
  await mkdir(join(stage, 'dist'), { recursive: true });
  const metadata = ['CHANGELOG.md', 'README.md', 'LICENSE'].filter((file) =>
    existsSync(join(directory, file)),
  );
  for (const file of new Set([...manifest.files, ...metadata])) {
    if (file !== 'dist' && file !== 'src') await cp(join(directory, file), join(stage, file), { recursive: true });
  }

  for (const [source, output] of entries) {
    const result = await Bun.build({
      entrypoints: [join(directory, source)],
      target: 'node',
      external,
    });
    const artifact = result.outputs[0];
    if (artifact === undefined) throw new Error(`No npm build output for ${manifest.name}/${source}`);
    await Bun.write(join(stage, output), artifact);
  }
  for (const [name, source] of Object.entries(declarationEntries)) {
    const declarations = await rolldown({
      input: { [name]: source },
      cwd: directory,
      external: (id) =>
        declarationExternal.some((dependency) => id === dependency || id.startsWith(`${dependency}/`)),
      plugins: [
        dts({ cwd: directory, dtsOnly: true, tsconfig: join(root, 'scripts/tsconfig.publish.json') }),
      ],
    });
    try {
      await declarations.write({ dir: join(stage, 'dist'), format: 'esm' });
    } finally {
      await declarations.close();
    }
  }
  if (bin !== undefined) await chmod(join(stage, bin), 0o755);

  await Bun.write(
    join(stage, 'package.json'),
    JSON.stringify(
      {
        ...manifest,
        bin: bin === undefined ? undefined : { mf: bin },
        exports,
        files: manifest.files.filter((file) => file !== 'src'),
        dependencies: {
          ...dependencies,
          ...('@effect/platform-node' in (manifest.dependencies ?? {})
            ? { '@effect/platform-node': manifest.dependencies?.['@effect/platform-node'] }
            : {}),
        },
        publishConfig: { access: manifest.publishConfig.access },
        devDependencies: undefined,
        scripts: undefined,
      },
      null,
      2,
    ) + '\n',
  );
  console.log(`Staged ${manifest.name}@${manifest.version} for npm`);
}
