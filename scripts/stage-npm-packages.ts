import { existsSync } from 'node:fs';
import { chmod, cp, mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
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

  // Keep public dependencies shared across the CLI and its domains. Bundle the
  // private workspace helpers so consumers never have to fetch them from npm.
  const external = Object.keys({ ...dependencies, ...manifest.peerDependencies }).flatMap((name) => [
    name,
    `${name}/*`,
  ]);
  const bin = manifest.bin?.mf?.replace(/^\.\//, '');
  const exports: Record<string, string | { types: string; import: string; default: string }> = {};
  const entries = new Map<string, string>();
  for (const [name, entry] of Object.entries(manifest.exports)) {
    if (name === './package.json') {
      exports[name] = './package.json';
      continue;
    }
    const source = typeof entry === 'string' ? entry : entry.types;
    const output = typeof entry === 'string' ? './dist/index.js' : entry.import;
    exports[name] = { types: source, import: output, default: output };
    entries.set(source, output);
  }
  if (bin !== undefined) entries.set('./src/main.ts', bin);

  await rm(stage, { recursive: true, force: true });
  await mkdir(join(stage, 'dist'), { recursive: true });
  const metadata = ['CHANGELOG.md', 'README.md', 'LICENSE'].filter((file) =>
    existsSync(join(directory, file)),
  );
  for (const file of new Set([...manifest.files, ...metadata])) {
    if (file !== 'dist') await cp(join(directory, file), join(stage, file), { recursive: true });
  }

  for (const [source, output] of entries) {
    const result = await Bun.build({
      entrypoints: [join(directory, source)],
      target: 'bun',
      external,
    });
    const artifact = result.outputs[0];
    if (artifact === undefined) throw new Error(`No npm build output for ${manifest.name}/${source}`);
    await Bun.write(join(stage, output), artifact);
  }
  if (bin !== undefined) await chmod(join(stage, bin), 0o755);

  await Bun.write(
    join(stage, 'package.json'),
    JSON.stringify(
      {
        ...manifest,
        bin: bin === undefined ? undefined : { mf: bin },
        exports,
        dependencies,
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
