import { Result, Schema } from 'effect';

/**
 * One artifact manifest per package, and the one reader every doctor uses.
 *
 * A manifest names each artifact the package ships by `kind`, `name`, `source`
 * (package-relative) and `target` (workspace-relative). Both paths follow from
 * the kind and name, so no package carries a hardcoded `*_NAMES` array and no
 * second path table can drift. Its `retired`
 * list names each artifact a past release shipped and a later one dropped. The
 * JSON module is imported by the package's doctor, which is what makes the
 * compiled binary carry its manifest.
 */

/** Every artifact kind doctor knows how to install. */
export const ARTIFACT_KINDS = [
  'skill',
  'profile',
  'prompt',
  'principle',
  'playbook',
  'trait',
] as const;

/** One artifact kind. Closed union: adding a kind is a code change. */
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];

/** A tree is a directory of files; a file is one artifact. */
export type ArtifactForm = 'tree' | 'file';

/** One shipped artifact. */
export interface ArtifactEntry {
  /** Artifact kind. */
  readonly kind: ArtifactKind;
  /** Directory name (tree) or file stem (file). */
  readonly name: string;
  /** Package-relative source path. */
  readonly source: string;
  /** Workspace-relative install path. */
  readonly target: string;
  /** Omit for artifacts installed whenever the domain is installed. */
  readonly pack?: string;
}

/** An artifact a past release shipped and a later one dropped. The list only grows. */
export interface RetiredEntry {
  /** Artifact kind. */
  readonly kind: ArtifactKind;
  /** Directory name (tree) or file stem (file). */
  readonly name: string;
  /** The first release that no longer ships it, `MAJOR.MINOR.PATCH`. */
  readonly since: string;
  /** `hashArtifact` of an unedited installed copy from the last release that shipped it. */
  readonly hash: string;
}

/** A package's complete artifact set. */
export interface ArtifactManifest {
  readonly schema: 2;
  readonly package: string;
  readonly artifacts: ReadonlyArray<ArtifactEntry>;
  readonly retired: ReadonlyArray<RetiredEntry>;
}

/** A manifest that passed validation, or why it did not. */
export type LoadedManifest =
  | { readonly ok: true; readonly manifest: ArtifactManifest }
  | { readonly ok: false; readonly problem: string };

/** Form of each kind: trees carry required files, files are single artifacts. */
export const ARTIFACT_FORMS = {
  skill: 'tree',
  profile: 'tree',
  prompt: 'file',
  principle: 'tree',
  playbook: 'tree',
  trait: 'file',
} satisfies Record<ArtifactKind, ArtifactForm>;

/** The file a tree kind must ship, or undefined for file kinds. */
export const REQUIRED_TREE_FILE = {
  skill: 'SKILL.md',
  profile: 'PROFILE.md',
  prompt: undefined,
  principle: 'PRINCIPLE.md',
  playbook: 'PLAYBOOK.md',
  trait: undefined,
} satisfies Record<ArtifactKind, string | undefined>;

/** The extension a file kind installs with, or undefined for tree kinds. */
export const FILE_EXTENSION = {
  skill: undefined,
  profile: undefined,
  prompt: '.json',
  principle: undefined,
  playbook: undefined,
  trait: '.md',
} satisfies Record<ArtifactKind, string | undefined>;

/** The package directory each kind ships from. */
export const SOURCE_ROOT = {
  skill: 'skills',
  profile: 'profiles',
  prompt: 'prompts',
  principle: 'principles',
  playbook: 'playbooks',
  trait: 'traits',
} satisfies Record<ArtifactKind, string>;

/** The workspace directory each kind installs under. */
export const INSTALL_ROOT = {
  skill: '.agents/skills',
  profile: '.agents/@montflow/profiles',
  prompt: '.agents/@montflow/prompts',
  principle: '.agents/@montflow/principles',
  playbook: '.agents/@montflow/playbooks',
  trait: '.agents/@montflow/traits',
} satisfies Record<ArtifactKind, string>;

/** The repo-owned extension store inside a kind's install root: never an artifact. */
export const EXTENSION_STORE = {
  skill: undefined,
  profile: undefined,
  prompt: undefined,
  principle: 'extensions',
  playbook: 'extensions',
  trait: 'extensions',
} satisfies Record<ArtifactKind, string | undefined>;

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** A `MAJOR.MINOR.PATCH` release version, one capture group per number. */
export const VERSION_PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** The `sha256-<hex>` form of every artifact hash. */
export const HASH_PATTERN = /^sha256-[0-9a-f]{64}$/;

/** The JSON shape a package manifest must decode as. */
const ManifestSchema = Schema.Struct({
  schema: Schema.Literal(2),
  package: Schema.String,
  artifacts: Schema.Array(
    Schema.Struct({
      kind: Schema.Literals(ARTIFACT_KINDS),
      name: Schema.String,
      source: Schema.String,
      target: Schema.String,
      pack: Schema.optionalKey(Schema.String.check(Schema.isPattern(SLUG_PATTERN))),
    }),
  ),
  retired: Schema.Array(
    Schema.Struct({
      kind: Schema.Literals(ARTIFACT_KINDS),
      name: Schema.String,
      since: Schema.String,
      hash: Schema.String,
    }),
  ),
});

/** A decoded but not yet path-validated manifest. */
type DecodedManifest = typeof ManifestSchema.Type;

/** A safe relative path: no absolute root, no traversal, no backslashes. */
export const isSafeRelativePath = (value: string): boolean => {
  if (value === '' || value.startsWith('/') || value.includes('\\')) return false;

  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..');
};

/** The install path a kind and name must resolve to. */
export const expectedTarget = (kind: ArtifactKind, name: string): string => {
  const root = INSTALL_ROOT[kind];
  const extension = FILE_EXTENSION[kind];

  return extension === undefined ? `${root}/${name}` : `${root}/${name}${extension}`;
};

/** The package path a kind and name must ship from. */
export const expectedSource = (kind: ArtifactKind, name: string): string => {
  const root = SOURCE_ROOT[kind];
  const extension = FILE_EXTENSION[kind];

  return extension === undefined ? `${root}/${name}` : `${root}/${name}${extension}`;
};

/** Why one decoded entry is not a valid manifest entry, if it is not. */
const entryProblem = (
  entry: DecodedManifest['artifacts'][number],
  index: number,
): string | undefined => {
  if (!SLUG_PATTERN.test(entry.name)) {
    return `artifacts[${index}].name is not a slug`;
  }

  const source = expectedSource(entry.kind, entry.name);

  if (entry.source !== source) {
    return `artifacts[${index}].source must be '${source}' for ${entry.kind} '${entry.name}'`;
  }

  const target = expectedTarget(entry.kind, entry.name);

  if (entry.target !== target) {
    return `artifacts[${index}].target must be '${target}' for ${entry.kind} '${entry.name}'`;
  }

  return undefined;
};

/** Why one decoded retired entry is not a valid tombstone, if it is not. */
const retiredProblem = (entry: RetiredEntry, index: number): string | undefined => {
  if (!SLUG_PATTERN.test(entry.name)) return `retired[${index}].name is not a slug`;

  if (!VERSION_PATTERN.test(entry.since)) {
    return `retired[${index}].since is not a MAJOR.MINOR.PATCH version`;
  }

  if (!HASH_PATTERN.test(entry.hash)) {
    return `retired[${index}].hash is not a sha256-<64 lowercase hex> hash`;
  }

  return undefined;
};

/**
 * Validate the JSON module a package imported from its `artifacts.json`.
 *
 * Returns a discriminated union rather than throwing so a doctor can report a
 * broken package as `blocked` instead of crashing or, worse, reading an empty
 * manifest as "nothing to install".
 * @param raw - the imported JSON value
 * @param expectedPackage - the package name the manifest must declare
 * @returns the manifest, or the first validation problem
 */
// oxlint-disable-next-line anti-slop/no-unknown-parameters -- imported JSON is an external boundary decoded by Schema on the next statement.
export const loadManifest = (raw: unknown, expectedPackage: string): LoadedManifest => {
  const decoded = Result.try(() => Schema.decodeUnknownSync(ManifestSchema)(raw));

  if (Result.isFailure(decoded)) {
    return { ok: false, problem: `artifacts.json does not decode: ${String(decoded.failure)}` };
  }

  const manifest = decoded.success;

  if (manifest.package !== expectedPackage) {
    return {
      ok: false,
      problem: `artifacts.json declares package '${manifest.package}', expected '${expectedPackage}'`,
    };
  }

  if (manifest.artifacts.length === 0) {
    return { ok: false, problem: 'artifacts.json must declare at least one artifact' };
  }

  const entries: Array<ArtifactEntry> = [];
  const seen = new Set<string>();

  for (const [index, entry] of manifest.artifacts.entries()) {
    const problem = entryProblem(entry, index);

    if (problem !== undefined) return { ok: false, problem };
    const key = `${entry.kind}:${entry.name}`;

    if (seen.has(key)) return { ok: false, problem: `artifacts.json declares ${key} twice` };
    seen.add(key);
    entries.push(entry);
  }

  const retired: Array<RetiredEntry> = [];
  const retiredKeys = new Set<string>();

  for (const [index, entry] of manifest.retired.entries()) {
    const problem = retiredProblem(entry, index);

    if (problem !== undefined) return { ok: false, problem };
    const key = `${entry.kind}:${entry.name}`;

    if (retiredKeys.has(key)) return { ok: false, problem: `artifacts.json retires ${key} twice` };

    if (seen.has(key)) {
      return {
        ok: false,
        problem: `artifacts.json both ships and retires ${key}; drop its retired entry`,
      };
    }

    retiredKeys.add(key);
    retired.push({ kind: entry.kind, name: entry.name, since: entry.since, hash: entry.hash });
  }

  return {
    ok: true,
    manifest: { schema: 2, package: manifest.package, artifacts: entries, retired },
  };
};

/**
 * The names a manifest declares for one kind, in manifest order.
 * @param loaded - a validated or rejected manifest
 * @param kind - artifact kind
 * @returns installed names; empty when the manifest could not be loaded
 */
export const namesOf = (loaded: LoadedManifest, kind: ArtifactKind): ReadonlyArray<string> =>
  loaded.ok
    ? loaded.manifest.artifacts.filter((entry) => entry.kind === kind).map((entry) => entry.name)
    : [];

/**
 * One name by position, for packages whose CLI names a specific artifact.
 * A manifest that does not carry the entry is a build error, not a runtime one.
 * @param loaded - a validated or rejected manifest
 * @param kind - artifact kind
 * @param index - position in manifest order
 * @returns the name
 */
export const nameAt = (loaded: LoadedManifest, kind: ArtifactKind, index: number): string => {
  const name = namesOf(loaded, kind)[index];

  if (name === undefined) {
    throw new Error(`artifacts.json does not declare ${kind} #${index}`);
  }

  return name;
};

/**
 * The manifest's entries for one kind.
 * @param loaded - a validated or rejected manifest
 * @param kind - artifact kind
 * @returns matching entries in manifest order
 */
export const entriesOf = (
  loaded: LoadedManifest,
  kind: ArtifactKind,
): ReadonlyArray<ArtifactEntry> =>
  loaded.ok ? loaded.manifest.artifacts.filter((entry) => entry.kind === kind) : [];
