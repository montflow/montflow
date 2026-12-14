import { Effect, FileSystem, Path } from 'effect';
import {
  type InstalledState,
  type LoadedManifest,
  type ArtifactEntry,
  type PayloadFiles,
  type PayloadInstall,
  type PayloadDoctorResult,
  type RetiredArtifact,
  STANDALONE_OWNER,
  loadManifest,
  nameAt,
  resolvePayload as resolveSharedPayload,
  doctorPackageRoot,
  runPayloadDoctor,
  type EmbeddedPayload,
} from '@montflow/cli';
import * as Selection from '../../modules/selection/index.js';
import { EMBEDDED_PAYLOAD } from './embedded-payload.generated.js';
import manifestJson from '../../../artifacts.json' with { type: 'json' };

/**
 * `mf skills doctor` — the binary, and the `/mf-skills` slash command of the
 * same name: check `<root>/.agents/skills/` against the skills this package
 * ships, and repair what it can.
 *
 * The manifest owns the skill list and the shared engine owns compare/install;
 * this module names the package's roots and invocation, and which standalone
 * skills `mf skills sync` installed the config no longer selects.
 */

/** The validated manifest this package ships. */
export const MANIFEST: LoadedManifest = loadManifest(manifestJson, '@montflow/skills');

/** Skills shipped with the package and installed into a repo. */
export const SKILL_NAMES = [
  nameAt(MANIFEST, 'skill', 0),
  nameAt(MANIFEST, 'skill', 1),
  nameAt(MANIFEST, 'skill', 2),
] as const;

/** The default way a caller reaches `doctor` when it does not say. */
export const DEFAULT_DOCTOR_INVOCATION = '/mf-skills doctor';

/** A skill's packaged files, as filename → contents. */
export type SkillPayload = PayloadFiles;

/** Where a resolved payload came from. */
export type PayloadOrigin = 'package' | 'embedded';

/** Outcome for one shipped skill. */
export type SkillStatus = PayloadInstall;

/** Outcome of a doctor run across every shipped skill. */
export interface DoctorResult {
  readonly status: PayloadDoctorResult['status'];
  readonly healthy: boolean;
  readonly skills: ReadonlyArray<PayloadInstall>;
  /** Every shipped skill, then each skill doctor retires. */
  readonly payloads: ReadonlyArray<PayloadInstall>;
  /** Skills in `.agents/skills/` montflow did not install: reported, never touched. */
  readonly user: ReadonlyArray<PayloadInstall>;
  readonly message: string;
}

/** How to run: repair what can be repaired, or only report. */
export interface DoctorOptions {
  /** Report only — never write. */
  readonly check?: boolean;
  /** How the caller reaches `doctor`, used in the report's fix line. */
  readonly invocation?: string | undefined;
}

/** Directory the package ships its skills in. Absent in a compiled binary. */
export const shippedSkillsDir = (path: Path.Path): string =>
  path.join(path.resolve(doctorPackageRoot(import.meta.dirname)), 'skills');

/** Directory `doctor` installs one skill into. */
export const installedSkillDir = (path: Path.Path, root: string, name: string): string =>
  path.join(root, '.agents', 'skills', name);

/** The manifest entry for one skill. */
const entryOf = (name: string): ArtifactEntry => ({
  kind: 'skill',
  name,
  source: `skills/${name}`,
  target: `.agents/skills/${name}`,
});

/** Every payload this package ships, as the generated embed type. */
export const embeddedPayloads = (): EmbeddedPayload => EMBEDDED_PAYLOAD;

/**
 * Resolve one skill's payload, preferring the package directory and falling
 * back to the embedded copy for a compiled binary.
 * @param fs - filesystem service
 * @param path - path service
 * @param name - skill name
 * @param shippedDir - the package `skills/` directory, which may not exist
 * @returns the payload and its origin, or undefined when it is unavailable
 */
export const readPayload = (
  fs: FileSystem.FileSystem,
  path: Path.Path,
  name: string,
  shippedDir: string,
): Effect.Effect<
  | { readonly files: SkillPayload; readonly origin: PayloadOrigin; readonly source: string }
  | undefined
> => resolveSharedPayload(fs, path, path.dirname(shippedDir), entryOf(name), EMBEDDED_PAYLOAD);

/**
 * The standalone skills (lock owner `montflow`) the config deselects. An
 * ejected skill is the repo's and is never retired.
 * @param root - repo root that owns `.agents/skills/`
 * @param installed - the config and lock doctor read
 * @returns one retired artifact per deselected skill, with the key that ruled it out
 */
const deselectedSkills = (
  root: string,
  { config, lock }: InstalledState,
): Effect.Effect<ReadonlyArray<RetiredArtifact>, never, FileSystem.FileSystem | Path.Path> =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const selection = config.skills ?? {};

    const standalone = Object.entries(lock?.artifacts ?? {}).filter(
      ([, entry]) => entry.package === STANDALONE_OWNER && entry.kind === 'skill',
    );

    const judged = yield* Effect.forEach(standalone, ([key]) =>
      Effect.gen(function* () {
        const name = path.basename(key);

        if (Selection.isEjected(selection, name)) return [];

        const markdown = yield* fs
          .readFileString(path.join(root, key, 'SKILL.md'))
          .pipe(Effect.orElseSucceed(() => undefined));

        const verdict = Selection.verdictOf(selection, Selection.candidateOf(name, markdown));

        return verdict === 'selected'
          ? []
          : [{ path: key, reason: Selection.DESELECTED_REASON[verdict] }];
      }),
    );

    return judged.flat();
  });

/**
 * Check every shipped skill under `<root>/.agents/skills/` and, unless `check`
 * is set, rewrite the copies that are missing, stale, or holding a different
 * file set. Idempotent: a current skill is never rewritten. A standalone skill
 * the config deselects is deleted unless it was edited, which keeps it with a
 * warning.
 * @param root - repo root that owns `.agents/skills/`
 * @param options - set `check` to report without writing
 * @returns per-skill outcomes, the aggregate status, and a one-line message
 */
export const runDoctor = (root: string, options: DoctorOptions = {}): Effect.Effect<DoctorResult> =>
  runPayloadDoctor(root, MANIFEST, {
    check: options.check === true,
    packageRoot: doctorPackageRoot(import.meta.dirname),
    embedded: EMBEDDED_PAYLOAD,
    invocation: options.invocation ?? DEFAULT_DOCTOR_INVOCATION,
    subject: 'skills',
    retire: (installed) => deselectedSkills(root, installed),
  });

/**
 * Human-readable doctor summary: one line per skill.
 * @param result - result from {@link runDoctor}
 * @returns newline-joined per-skill lines
 */
export const doctorMessage = (result: DoctorResult): string => result.message;
