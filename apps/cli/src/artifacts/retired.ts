import { Effect, FileSystem, Path, Result, Schema, Stream } from 'effect';
import { ChildProcess } from 'effect/process';
import { hashFileBytes, hashTreeBytes } from '../config/index.js';
import {
  ARTIFACT_FORMS,
  ARTIFACT_KINDS,
  type ArtifactKind,
  type ArtifactManifest,
  type RetiredEntry,
  VERSION_PATTERN,
  loadManifest,
} from '../modules/manifest/index.js';

/**
 * The release rule for `retired`, checked against each package's last release
 * tag: an artifact that left `artifacts` has a tombstone, a tombstone the tag
 * carried is unchanged, and a new tombstone holds the hash of the tag's copy.
 */

/** What the check found across every package that ships an `artifacts.json`. */
export interface RetiredCheck {
  /** Manifests compared with a release tag. */
  readonly compared: number;
  /** Packages with nothing to compare, and why. */
  readonly notes: ReadonlyArray<string>;
  /** One message per broken rule. */
  readonly findings: ReadonlyArray<string>;
}

const PackageJson = Schema.fromJsonString(Schema.Struct({ name: Schema.String }));

const ManifestJson = Schema.fromJsonString(Schema.Unknown);

const TagEntry = Schema.Struct({
  kind: Schema.Literals(ARTIFACT_KINDS),
  name: Schema.String,
  source: Schema.String,
});

const Tombstone = Schema.Struct({
  kind: Schema.Literals(ARTIFACT_KINDS),
  name: Schema.String,
  since: Schema.String,
  hash: Schema.String,
});

const TombstoneJson = Schema.fromJsonString(Tombstone);

/** The fields the rule reads from a tagged manifest, in either name it had. */
const TagManifest = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({
      artifacts: Schema.Array(TagEntry),
      retired: Schema.optionalKey(Schema.Array(Tombstone)),
    }),
    Schema.Struct({ payloads: Schema.Array(TagEntry) }),
  ]),
);

type TagEntry = typeof TagEntry.Type;

/** A manifest as a release tag shipped it. */
interface TaggedManifest {
  readonly artifacts: ReadonlyArray<TagEntry>;
  readonly retired: ReadonlyArray<RetiredEntry>;
}

const key = (entry: { readonly kind: ArtifactKind; readonly name: string }): string =>
  `${entry.kind}:${entry.name}`;

/** Run git in `root`: its stdout on exit 0, undefined on any other exit. */
const git = (root: string, args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const child = yield* ChildProcess.make('git', [...args], {
      cwd: root,
      stdin: 'ignore',
      stderr: 'ignore',
    });

    const [stdout, code] = yield* Effect.all([Stream.mkUint8Array(child.stdout), child.exitCode], {
      concurrency: 'unbounded',
    });

    return code === 0 ? stdout : undefined;
  }).pipe(Effect.scoped);

const decoder = new TextDecoder();

const gitText = (root: string, args: ReadonlyArray<string>) =>
  git(root, args).pipe(
    Effect.map((bytes) => (bytes === undefined ? undefined : decoder.decode(bytes))),
  );

/** The numbers of a `MAJOR.MINOR.PATCH` release version. */
const releaseParts = (version: string): ReadonlyArray<number> | undefined =>
  VERSION_PATTERN.exec(version)?.slice(1).map(Number);

const byNewest = (left: ReadonlyArray<number>, right: ReadonlyArray<number>): number => {
  for (const [index, part] of right.entries()) {
    const other = left[index] ?? 0;

    if (part !== other) return part - other;
  }

  return 0;
};

/** The newest `<name>@MAJOR.MINOR.PATCH` version among `tags`, or undefined. */
const lastRelease = (tags: ReadonlyArray<string>, name: string): string | undefined =>
  tags
    .flatMap((tag) => {
      const version = tag.slice(name.length + 1);
      const parts = tag.startsWith(`${name}@`) ? releaseParts(version) : undefined;

      return parts === undefined ? [] : [{ version, parts }];
    })
    .toSorted((left, right) => byNewest(left.parts, right.parts))[0]?.version;

const nextPatch = (version: string): string => {
  const [major = 0, minor = 0, patch = 0] = releaseParts(version) ?? [];

  return `${major}.${minor}.${patch + 1}`;
};

/** The manifest `tag` shipped under `dir`, as `artifacts.json` or the older `payload.json`. */
const taggedManifest = (root: string, tag: string, dir: string) =>
  Effect.gen(function* () {
    for (const file of ['artifacts.json', 'payload.json']) {
      const text = yield* gitText(root, ['show', `${tag}:${dir}/${file}`]);

      if (text === undefined) continue;
      const decoded = Schema.decodeUnknownResult(TagManifest)(text);

      if (Result.isFailure(decoded)) return { problem: `${tag}:${dir}/${file} does not decode` };
      const manifest = decoded.success;

      return 'payloads' in manifest
        ? ({ artifacts: manifest.payloads, retired: [] } satisfies TaggedManifest)
        : ({
            artifacts: manifest.artifacts,
            retired: manifest.retired ?? [],
          } satisfies TaggedManifest);
    }

    return undefined;
  });

/**
 * `hashArtifact` of an unedited installed copy of `entry` as `tag` shipped it:
 * the source's files at the tag, without the dot entries doctor never installs.
 */
const hashAtTag = (root: string, tag: string, dir: string, entry: TagEntry) =>
  Effect.gen(function* () {
    const source = `${dir}/${entry.source}`;

    if (ARTIFACT_FORMS[entry.kind] === 'file') {
      const bytes = yield* git(root, ['cat-file', 'blob', `${tag}:${source}`]);

      return bytes === undefined ? undefined : yield* hashFileBytes(bytes);
    }

    const listing = yield* gitText(root, ['ls-tree', '-r', '-z', tag, '--', `${source}/`]);
    const files: Record<string, Uint8Array> = {};

    for (const line of (listing ?? '').split('\0').filter((row) => row !== '')) {
      const [meta = '', file = ''] = line.split('\t');
      const relative = file.slice(source.length + 1);

      if (relative.split('/').some((segment) => segment.startsWith('.'))) continue;
      const bytes = yield* git(root, ['cat-file', 'blob', meta.split(' ')[2] ?? '']);

      if (bytes === undefined) return undefined;
      files[relative] = bytes;
    }

    return Object.keys(files).length === 0 ? undefined : yield* hashTreeBytes(files);
  });

/** The tombstone line to paste into `retired`. */
const tombstoneJson = (entry: RetiredEntry): string => Schema.encodeSync(TombstoneJson)(entry);

/** Compare one package's manifest with its last release tag. */
const comparePackage = (
  root: string,
  dir: string,
  tag: string,
  since: string,
  current: ArtifactManifest,
  previous: TaggedManifest,
) =>
  Effect.gen(function* () {
    const file = `${dir}/artifacts.json`;
    const findings: Array<string> = [];
    const shipped = new Set(current.artifacts.map(key));
    const retired = new Map(current.retired.map((entry) => [key(entry), entry]));
    const tagRetired = new Map(previous.retired.map((entry) => [key(entry), entry]));
    const tagShipped = new Map(previous.artifacts.map((entry) => [key(entry), entry]));

    const hashOf = Effect.fn(function* (entry: TagEntry) {
      const hash = yield* hashAtTag(root, tag, dir, entry);

      if (hash === undefined)
        findings.push(`${file}: cannot read ${dir}/${entry.source} at ${tag}`);

      return hash;
    });

    for (const entry of previous.artifacts) {
      if (shipped.has(key(entry)) || retired.has(key(entry))) continue;
      const hash = yield* hashOf(entry);

      if (hash === undefined) continue;
      findings.push(
        `${file}: ${key(entry)} left "artifacts" after ${tag} without a "retired" entry. Add this entry to "retired", and set "since" to the release that drops it if that is not ${since}:\n  ${tombstoneJson({ kind: entry.kind, name: entry.name, since, hash })}`,
      );
    }

    for (const [name, entry] of tagRetired) {
      const now = retired.get(name);

      if (now === undefined && shipped.has(name)) continue;

      if (now === undefined || now.since !== entry.since || now.hash !== entry.hash) {
        findings.push(
          `${file}: the ${name} tombstone ${now === undefined ? 'is gone' : 'changed'} since ${tag}. "retired" only grows. Restore it:\n  ${tombstoneJson(entry)}`,
        );
      }
    }

    for (const [name, entry] of retired) {
      if (tagRetired.has(name)) continue;
      const copy = tagShipped.get(name);

      if (copy === undefined) {
        findings.push(`${file}: ${name} is retired, but ${tag} did not ship it. Remove the entry.`);
        continue;
      }

      const hash = yield* hashOf(copy);

      if (hash !== undefined && hash !== entry.hash) {
        findings.push(
          `${file}: the ${name} tombstone hash does not match its copy at ${tag}. Set "hash" to ${hash}`,
        );
      }
    }

    return findings;
  });

/**
 * Compare every `packages/*\/artifacts.json` under `root` with its package's
 * newest release tag reachable from HEAD.
 * @param root - the repository root
 * @returns the compared count, notes, and findings
 */
export const checkRetired = Effect.fn(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  if ((yield* gitText(root, ['rev-parse', '--is-shallow-repository']))?.trim() === 'true') {
    return {
      compared: 0,
      notes: [],
      findings: [
        `${root} is a shallow clone, so no release tag is reachable from HEAD. Run: git fetch --unshallow --tags`,
      ],
    } satisfies RetiredCheck;
  }

  const tags = ((yield* gitText(root, ['tag', '--merged', 'HEAD'])) ?? '').split('\n');
  const packagesDir = path.join(root, 'packages');

  const packages: Array<{
    readonly dir: string;
    readonly name: string;
    readonly version: string | undefined;
  }> = [];

  for (const entry of (yield* fs.readDirectory(packagesDir)).toSorted()) {
    if (!(yield* fs.exists(path.join(packagesDir, entry, 'artifacts.json')))) continue;

    const pkg = yield* Schema.decodeUnknownEffect(PackageJson)(
      yield* fs.readFileString(path.join(packagesDir, entry, 'package.json')),
    );

    packages.push({
      dir: `packages/${entry}`,
      name: pkg.name,
      version: lastRelease(tags, pkg.name),
    });
  }

  const released = packages.some((pkg) => pkg.version !== undefined);
  const notes: Array<string> = [];
  const findings: Array<string> = [];
  let compared = 0;

  for (const { dir, name, version } of packages) {
    if (version === undefined) {
      if (released)
        notes.push(`${name}: no release tag reachable from HEAD, so nothing to compare`);
      else
        findings.push(
          `${name}: no ${name}@<version> release tag is reachable from HEAD. Run: git fetch --tags`,
        );
      continue;
    }

    const tag = `${name}@${version}`;

    const raw = Schema.decodeUnknownResult(ManifestJson)(
      yield* fs.readFileString(path.join(root, dir, 'artifacts.json')),
    );

    const loaded = Result.isFailure(raw)
      ? { ok: false as const, problem: 'artifacts.json is not JSON' }
      : loadManifest(raw.success, name);

    if (!loaded.ok) {
      findings.push(`${dir}/artifacts.json: ${loaded.problem}`);
      continue;
    }

    const previous = yield* taggedManifest(root, tag, dir);

    if (previous === undefined) {
      notes.push(`${name}: ${tag} has no artifact manifest, so nothing to compare`);
      continue;
    }

    if ('problem' in previous) {
      findings.push(previous.problem);
      continue;
    }

    compared += 1;
    findings.push(
      ...(yield* comparePackage(root, dir, tag, nextPatch(version), loaded.manifest, previous)),
    );
  }

  return { compared, notes, findings } satisfies RetiredCheck;
});
