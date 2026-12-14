import { Effect, FileSystem, Path, Result, Schema } from 'effect';
import { EMBEDDED_PAYLOAD_PATH, generateEmbeddedPayload } from '../modules/embed/index.js';
import {
  ARTIFACT_FORMS,
  ARTIFACT_KINDS,
  type ArtifactEntry,
  type ArtifactManifest,
  REQUIRED_TREE_FILE,
  SOURCE_ROOT,
  expectedSource,
  loadManifest,
} from '../modules/manifest/index.js';

/**
 * Hold every `packages/*\/artifacts.json` to the package on disk: the manifest
 * loads, each declared source exists in its kind's form, each entry in a kind
 * root is declared, no retired artifact keeps its source, package.json `files`
 * ships the manifest and every source, and the committed embed is what the
 * generator writes now.
 */

/** One entry under a package's kind roots. */
export type EntryType = 'file' | 'directory';

/** What the check reads from one `packages/<dir>/`. */
export interface PackageListing {
  /** Repo-relative package directory, such as `packages/mf-skills`. */
  readonly dir: string;
  /** The text of the package's `package.json`. */
  readonly packageJson: string;
  /** The text of `artifacts.json`, or undefined when the package has none. */
  readonly manifest: string | undefined;
  /** Each kind root that exists and everything under it, keyed by package-relative path. */
  readonly entries: ReadonlyMap<string, EntryType>;
}

/** One way a package disagrees with its manifest: one output line. */
export interface ManifestFinding {
  /** The package name, or its directory when `package.json` has no name. */
  readonly package: string;
  /** The repo-relative path at fault. */
  readonly path: string;
  readonly problem: string;
  readonly fix: string;
}

/** The pure part of one package's check. */
export interface PackageCheck {
  readonly findings: ReadonlyArray<ManifestFinding>;
  /** The manifest to regenerate the embed from, set only when every declared source is readable. */
  readonly embed: ArtifactManifest | undefined;
}

/** The result of the whole check. */
export interface ManifestCheck {
  /** Packages that ship an `artifacts.json`. */
  readonly packages: number;
  readonly findings: ReadonlyArray<ManifestFinding>;
}

const PackageJson = Schema.fromJsonString(
  Schema.Struct({ name: Schema.String, files: Schema.optionalKey(Schema.Array(Schema.String)) }),
);

const ManifestJson = Schema.fromJsonString(Schema.Unknown);

const KIND_BY_ROOT = new Map(ARTIFACT_KINDS.map((kind) => [SOURCE_ROOT[kind], kind]));

/** Why a declared source does not hold its artifact, if it does not. */
const sourceProblem = (
  listing: PackageListing,
  entry: ArtifactEntry,
): { readonly problem: string; readonly fix: string } | undefined => {
  const type = listing.entries.get(entry.source);
  const label = `${entry.kind} '${entry.name}'`;
  const source = `${listing.dir}/${entry.source}`;

  if (type === undefined) {
    return {
      problem: `${label} is declared but its source is missing`,
      fix: `restore ${source}, or drop its entry from ${listing.dir}/artifacts.json`,
    };
  }

  if (ARTIFACT_FORMS[entry.kind] === 'file') {
    return type === 'file'
      ? undefined
      : { problem: `${label} must be a file, not a directory`, fix: `make ${source} a file` };
  }

  if (type === 'file') {
    return {
      problem: `${label} must be a directory, not a file`,
      fix: `make ${source} a directory`,
    };
  }

  const required = REQUIRED_TREE_FILE[entry.kind];

  return required === undefined || listing.entries.get(`${entry.source}/${required}`) === 'file'
    ? undefined
    : { problem: `${label} has no ${required}`, fix: `add ${source}/${required}` };
};

/**
 * Check one package against its manifest without touching the filesystem.
 * @param listing - what the package holds
 * @returns the findings, and the manifest to regenerate the embed from
 */
export const checkPackage = (listing: PackageListing): PackageCheck => {
  const { dir, entries } = listing;
  const pkg = Schema.decodeUnknownResult(PackageJson)(listing.packageJson);

  const finding = (path: string, problem: string, fix: string): ManifestFinding => ({
    package: Result.isSuccess(pkg) ? pkg.success.name : dir,
    path: `${dir}/${path}`,
    problem,
    fix,
  });

  const roots = Object.values(SOURCE_ROOT).filter((root) => entries.get(root) === 'directory');

  if (listing.manifest === undefined) {
    return {
      embed: undefined,
      findings: roots.map((root) =>
        finding(
          root,
          `${root}/ holds artifacts, but the package has no artifacts.json`,
          `add ${dir}/artifacts.json that declares each entry in ${root}/`,
        ),
      ),
    };
  }

  if (Result.isFailure(pkg)) {
    return {
      embed: undefined,
      findings: [
        finding(
          'package.json',
          'package.json does not decode with a string "name"',
          `set "name" in ${dir}/package.json`,
        ),
      ],
    };
  }

  const { name, files = [] } = pkg.success;
  const raw = Schema.decodeUnknownResult(ManifestJson)(listing.manifest);

  const loaded = Result.isFailure(raw)
    ? { ok: false as const, problem: 'artifacts.json is not JSON' }
    : loadManifest(raw.success, name);

  if (!loaded.ok) {
    return {
      embed: undefined,
      findings: [
        finding(
          'artifacts.json',
          loaded.problem,
          `fix the field the problem names in ${dir}/artifacts.json`,
        ),
      ],
    };
  }

  const { manifest } = loaded;
  const findings: Array<ManifestFinding> = [];
  const declared = new Set(manifest.artifacts.map((entry) => entry.source));

  const retired = new Map(
    manifest.retired.map((entry) => [expectedSource(entry.kind, entry.name), entry]),
  );

  for (const entry of manifest.artifacts) {
    const broken = sourceProblem(listing, entry);

    if (broken !== undefined) findings.push(finding(entry.source, broken.problem, broken.fix));
  }

  const readable = findings.length === 0;

  for (const path of entries.keys()) {
    const [root = '', child, ...rest] = path.split('/');
    const kind = KIND_BY_ROOT.get(root);

    if (kind === undefined || child === undefined || rest.length > 0 || child.startsWith('.')) {
      continue;
    }

    if (declared.has(path) || retired.has(path)) continue;
    findings.push(
      finding(
        path,
        `artifacts.json declares no ${kind} with this source`,
        `add a ${kind} entry with source '${path}' to ${dir}/artifacts.json, or delete ${dir}/${path}`,
      ),
    );
  }

  for (const [source, entry] of retired) {
    if (!entries.has(source)) continue;
    findings.push(
      finding(
        source,
        `${entry.kind} '${entry.name}' is retired since ${entry.since}, but its source is still here`,
        `delete ${dir}/${source}, or move ${entry.kind}:${entry.name} from "retired" back to "artifacts"`,
      ),
    );
  }

  const shipped = files.map((entry) => entry.replace(/^\.\//, '').replace(/\/$/, ''));

  for (const file of ['artifacts.json', ...declared]) {
    if (shipped.some((entry) => file === entry || file.startsWith(`${entry}/`))) continue;
    findings.push(
      finding(
        file,
        `package.json "files" does not ship ${file}, so the npm package lacks it`,
        `add "${file.split('/')[0]}" to "files" in ${dir}/package.json`,
      ),
    );
  }

  return { embed: readable ? manifest : undefined, findings };
};

/** Every entry under one directory, the directory itself included, keyed by `prefix`-relative path. */
const listTree = Effect.fn(function* (base: string, prefix: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.join(base, prefix);

  if (!(yield* fs.exists(root))) return [];

  if ((yield* fs.stat(root)).type !== 'Directory') return [[prefix, 'file'] as const];

  const children = yield* Effect.forEach(
    yield* fs.readDirectory(root, { recursive: true }),
    (child) =>
      fs
        .stat(path.join(root, child))
        .pipe(
          Effect.map(
            (info) =>
              [
                `${prefix}/${child.split(path.sep).join('/')}`,
                info.type === 'Directory' ? 'directory' : 'file',
              ] as const,
          ),
        ),
    { concurrency: 'unbounded' },
  );

  return [[prefix, 'directory'] as const, ...children];
});

/** Read one package directory into a listing, or undefined when it has no package.json. */
const listPackage = Effect.fn(function* (root: string, dir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const packageJson = path.join(root, dir, 'package.json');
  const manifest = path.join(root, dir, 'artifacts.json');

  if (!(yield* fs.exists(packageJson))) return undefined;

  const trees = yield* Effect.forEach(Object.values(SOURCE_ROOT), (kindRoot) =>
    listTree(path.join(root, dir), kindRoot),
  );

  return {
    dir,
    packageJson: yield* fs.readFileString(packageJson),
    manifest: (yield* fs.exists(manifest)) ? yield* fs.readFileString(manifest) : undefined,
    entries: new Map<string, EntryType>(trees.flat()),
  } satisfies PackageListing;
});

/** The finding for a committed embed that is not what the generator writes now, if any. */
const embedFinding = Effect.fn(function* (root: string, dir: string, manifest: ArtifactManifest) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const committed = path.join(root, dir, EMBEDDED_PAYLOAD_PATH);
  const output = path.join(yield* fs.makeTempDirectoryScoped(), 'embedded-payload.generated.ts');
  yield* generateEmbeddedPayload({ packageRoot: path.join(root, dir), manifest, output });
  const fresh = yield* fs.readFileString(output);
  const present = yield* fs.exists(committed);

  if (present && (yield* fs.readFileString(committed)) === fresh) return [];

  return [
    {
      package: manifest.package,
      path: `${dir}/${EMBEDDED_PAYLOAD_PATH}`,
      problem: present
        ? 'the committed embed differs from what generate:payload writes now'
        : 'the embed is missing',
      fix: `bun run --cwd ${dir} generate:payload`,
    } satisfies ManifestFinding,
  ];
}, Effect.scoped);

/**
 * Check every package under `<root>/packages` that has an `artifacts.json` or a
 * kind root.
 * @param root - the repository root
 * @returns how many packages ship a manifest, and one finding per problem
 */
export const checkManifests = Effect.fn(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const findings: Array<ManifestFinding> = [];
  let packages = 0;

  for (const entry of (yield* fs.readDirectory(path.join(root, 'packages'))).toSorted()) {
    const listing = yield* listPackage(root, `packages/${entry}`);

    if (listing === undefined) continue;

    if (listing.manifest !== undefined) packages += 1;
    const result = checkPackage(listing);
    findings.push(...result.findings);

    if (result.embed !== undefined) {
      findings.push(...(yield* embedFinding(root, listing.dir, result.embed)));
    }
  }

  return { packages, findings } satisfies ManifestCheck;
});
