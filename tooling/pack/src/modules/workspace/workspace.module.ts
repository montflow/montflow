import { Effect, FileSystem, Path, Schema } from 'effect';

/** A workspace manifest, as packing consumes it. */
export interface Manifest {
  readonly name: string;
  readonly version?: string | undefined;
  readonly exports?: Readonly<Record<string, string>> | undefined;
  readonly dependencies?: Readonly<Record<string, string>> | undefined;
  readonly peerDependencies?: Readonly<Record<string, string>> | undefined;
}

/** One package in the workspace, by repo-relative directory. */
export interface WorkspacePackage {
  /** Repo-relative, POSIX separators (`packages/mf-profiles`). */
  readonly dir: string;
  readonly manifest: Manifest;
  readonly manifestPath: string;
}

/** Everything packing reads from the repository. */
export interface Workspace {
  readonly root: string;
  readonly packages: readonly WorkspacePackage[];
}

/** The groups `turbo` scans for packages. */
const GROUPS = ['packages', 'apps', 'tooling'] as const;

/** Read one JSON manifest. */
export const readManifest = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const text = yield* fs.readFileString(file);

    // SAFETY: the manifest is a package.json this repository owns; the workspace
    // scan reads only the fields `Manifest` names and fails on a missing one.
    const raw = (yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown))(
      text,
    )) as Manifest;

    return raw;
  });

/** Read every workspace package under the scanned groups. */
const readPackages = (root: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const packages: WorkspacePackage[] = [];

    for (const group of GROUPS) {
      const directory = path.join(root, group);

      if (!(yield* fs.exists(directory))) continue;

      for (const name of yield* fs.readDirectory(directory)) {
        const dir = `${group}/${name}`;
        const manifestPath = path.join(root, dir, 'package.json');

        if ((yield* fs.stat(path.join(root, dir))).type !== 'Directory') continue;

        if (!(yield* fs.exists(manifestPath))) continue;

        packages.push({ dir, manifestPath, manifest: yield* readManifest(manifestPath) });
      }
    }

    return packages;
  });

/** Read the repository state packing needs. */
export const readWorkspace = (root: string) =>
  readPackages(root).pipe(Effect.map((packages): Workspace => ({ root, packages })));

/**
 * A package that exposes an OpenCode plugin server entry. The adapter library
 * also ships a `./tui` seam module, so only `./server` identifies a plugin.
 */
export const hasPluginFace = (manifest: Manifest): boolean =>
  manifest.exports?.['./server'] !== undefined;

/** Every package the host can load as a plugin. */
export const pluginPackages = (workspace: Workspace): readonly WorkspacePackage[] =>
  workspace.packages.filter((entry) => hasPluginFace(entry.manifest));
