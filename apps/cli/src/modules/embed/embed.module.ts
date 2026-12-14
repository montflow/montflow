/**
 * The package build runs this generator to embed shipped artifacts from the
 * payload manifest. Doctor uses the embedded data when it cannot read files
 * from the package directory.
 */

import { Effect, FileSystem, Path, Schema } from 'effect';
import type { PlatformError } from 'effect/PlatformError';
import {
  ARTIFACT_FORMS,
  REQUIRED_TREE_FILE,
  type ArtifactEntry,
  type ArtifactKind,
  type ArtifactManifest,
} from '../manifest/index.js';

/** One artifact's files, keyed by filename. A file kind has exactly one entry. */
export type PayloadFiles = Readonly<Record<string, string>>;

/** Every artifact a package ships, keyed by kind and then by name. */
export type EmbeddedPayload = Readonly<Record<string, Readonly<Record<string, PayloadFiles>>>>;

/** The concrete map the generator fills before it is written as a module. */
interface EmbeddedBuckets {
  skill: Record<string, PayloadFiles>;
  profile: Record<string, PayloadFiles>;
  prompt: Record<string, PayloadFiles>;
  principle: Record<string, PayloadFiles>;
  playbook: Record<string, PayloadFiles>;
  trait?: Record<string, PayloadFiles>;
}

/** Empty buckets for every kind, so the generated module has a stable shape. */
const emptyBuckets = (): EmbeddedBuckets => ({
  skill: {},
  profile: {},
  prompt: {},
  principle: {},
  playbook: {},
});

/** Where each package commits its generated embed, relative to the package root. */
export const EMBEDDED_PAYLOAD_PATH = 'src/apps/doctor/embedded-payload.generated.ts';

/** Options for {@link generateEmbeddedPayload}. */
export interface GenerateEmbeddedPayloadOptions {
  /** The package directory that owns `source` paths. */
  readonly packageRoot: string;
  /** The validated package manifest. */
  readonly manifest: ArtifactManifest;
  /** The TypeScript module to write. */
  readonly output: string;
}

/** Services the generator reads from and writes to the filesystem through. */
type EmbedServices = FileSystem.FileSystem | Path.Path;

/**
 * Resolve every file of a tree artifact, nested directories included. Keys are
 * `/`-separated paths relative to the tree root (`references/notes.md`).
 * Dot entries are skipped at every level.
 */
const readTree = (
  dir: string,
  prefix = '',
): Effect.Effect<PayloadFiles, PlatformError, EmbedServices> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;

    const entries = (yield* fs.readDirectory(dir))
      .filter((entry) => !entry.startsWith('.'))
      .toSorted();

    const resolved = yield* Effect.forEach(
      entries,
      (
        entry,
      ): Effect.Effect<ReadonlyArray<readonly [string, string]>, PlatformError, EmbedServices> =>
        Effect.gen(function* () {
          const file = path.join(dir, entry);
          const info = yield* fs.stat(file);

          if (info.type === 'Directory') {
            return Object.entries(yield* readTree(file, `${prefix}${entry}/`));
          }

          return [[`${prefix}${entry}`, yield* fs.readFileString(file)] as const];
        }),
      { concurrency: 'unbounded' },
    );

    return Object.fromEntries(resolved.flat());
  });

/** Resolve one manifest entry to its files, refusing an incomplete tree. */
const readEntry = (
  packageRoot: string,
  entry: ArtifactEntry,
): Effect.Effect<PayloadFiles, PlatformError | Error, EmbedServices> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const source = path.join(packageRoot, entry.source);

    if (ARTIFACT_FORMS[entry.kind] === 'tree') {
      const files = yield* readTree(source);
      const required = REQUIRED_TREE_FILE[entry.kind];

      if (required !== undefined && files[required] === undefined) {
        return yield* Effect.fail(
          new Error(`${entry.kind} '${entry.name}' has no ${required} at '${source}'`),
        );
      }

      return files;
    }

    const basename = entry.source.split('/').at(-1) ?? entry.source;

    return { [basename]: yield* fs.readFileString(source) };
  });

/** Human-readable summary of what was embedded. */
const describe = (manifest: ArtifactManifest, embedded: EmbeddedBuckets): string => {
  const parts: Array<string> = [];

  // SAFETY: `EmbeddedBuckets` is constructed here with exactly the payload kind keys.
  for (const kind of Object.keys(embedded) as Array<ArtifactKind>) {
    const byName = embedded[kind];

    if (byName === undefined) continue;
    const names = Object.keys(byName);

    if (names.length === 0) continue;

    const bytes = Object.values(byName).reduce(
      (total, files) => total + Object.values(files).reduce((sum, text) => sum + text.length, 0),
      0,
    );

    parts.push(`${names.length} ${kind} (${bytes} bytes)`);
  }

  return `${manifest.package}: ${parts.join(', ')}`;
};

/**
 * Read every manifest entry and write one generated module.
 *
 * The filesystem wins at runtime, so this copy is a fallback for a compiled
 * binary only; a test per package asserts it equals the packaged bytes.
 * @param options - package root, validated manifest, and output path
 * @returns an Effect resolving to a summary of what was written
 */
export const generateEmbeddedPayload = (
  options: GenerateEmbeddedPayloadOptions,
): Effect.Effect<string, PlatformError | Error, EmbedServices> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const buckets = emptyBuckets();

    const resolved = yield* Effect.forEach(
      options.manifest.artifacts,
      (entry) =>
        readEntry(options.packageRoot, entry).pipe(Effect.map((files) => ({ entry, files }))),
      { concurrency: 'unbounded' },
    );

    for (const { entry, files } of resolved) {
      const byName = (buckets[entry.kind] ??= {});
      byName[entry.name] = files;
    }

    const body = `/**
 * DO NOT EDIT — generated by \`bun run generate:payload\`.
 *
 * The packaged payload, embedded verbatim so this package's compiled binary is
 * self-contained under \`bun build --compile\`, where the package directory does
 * not exist at runtime. \`doctor\` prefers a readable package directory and falls
 * back to this copy; the package's embedded-payload test fails if the two ever
 * diverge.
 *
 * Source: \`artifacts.json\`
 */
export const EMBEDDED_PAYLOAD: Readonly<Record<${Object.keys(buckets)
      .map((kind) => `'${kind}'`)
      .join(
        ' | ',
      )}, Readonly<Record<string, Readonly<Record<string, string>>>>>> = ${Schema.encodeSync(Schema.fromJsonString(Schema.Unknown, { space: 2 }))(buckets)};
`;

    yield* fs.makeDirectory(path.dirname(options.output), { recursive: true });
    yield* fs.writeFileString(options.output, body);

    return describe(options.manifest, buckets);
  });
