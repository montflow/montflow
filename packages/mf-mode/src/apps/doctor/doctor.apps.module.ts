import { Effect } from 'effect';
import {
  type LoadedManifest,
  type PayloadDoctorResult,
  type PayloadInstall,
  loadManifest,
  namesOf,
  doctorPackageRoot,
  runPayloadDoctor,
} from '@montflow/cli';
import { EMBEDDED_PAYLOAD } from './embedded-payload.generated.js';
import manifestJson from '../../../artifacts.json' with { type: 'json' };

/**
 * `mf mode doctor`: install or check what mf-mode ships into a workspace: the
 * `mf-mode` and `mf-mode-*` skills (`.agents/skills/`), the
 * `mf-mode-generic-worker` and `mf-mode-comment-sicko` profiles
 * (`.agents/@montflow/profiles/`), the principles
 * (`.agents/@montflow/principles/`), and the playbooks
 * (`.agents/@montflow/playbooks/`).
 *
 * Anything that neither the lock nor the manifest names, as shipped or
 * retired, is user data: doctor never reads, rewrites, or deletes it. The
 * roles file is never touched, and neither is the repo's principle and
 * playbook extension stores.
 */

/** The validated manifest this package ships. */
export const MANIFEST: LoadedManifest = loadManifest(manifestJson, '@montflow/mode');

export const SKILL_NAMES: ReadonlyArray<string> = namesOf(MANIFEST, 'skill');

export const PROFILE_NAMES: ReadonlyArray<string> = namesOf(MANIFEST, 'profile');

export const PRINCIPLE_NAMES: ReadonlyArray<string> = namesOf(MANIFEST, 'principle');

export const PLAYBOOK_NAMES: ReadonlyArray<string> = namesOf(MANIFEST, 'playbook');

export const DEFAULT_DOCTOR_INVOCATION = 'mf mode doctor';

export interface DoctorResult {
  readonly status: PayloadDoctorResult['status'];
  readonly healthy: boolean;
  /** Every shipped artifact, then each one the package no longer ships. */
  readonly payloads: ReadonlyArray<PayloadInstall>;
  /** Artifacts in the stores montflow did not install: reported, never touched. */
  readonly user: ReadonlyArray<PayloadInstall>;
  readonly message: string;
}

export interface DoctorOptions {
  /** Report only — never write. */
  readonly check?: boolean;
  /** How the caller reaches `doctor`, used in the report's fix line. */
  readonly invocation?: string | undefined;
}

/**
 * Check every shipped skill, profile, principle, and playbook and, unless `check` is set, rewrite
 * the copies that are missing or stale. Idempotent.
 * @param root - workspace root
 * @param options - set `check` to report without writing
 * @returns per-artifact outcomes, the aggregate status, and a one-line message
 */
export const runDoctor = (root: string, options: DoctorOptions = {}): Effect.Effect<DoctorResult> =>
  runPayloadDoctor(root, MANIFEST, {
    check: options.check === true,
    packageRoot: doctorPackageRoot(import.meta.dirname),
    embedded: EMBEDDED_PAYLOAD,
    invocation: options.invocation ?? DEFAULT_DOCTOR_INVOCATION,
    subject: 'mf-mode skills, profiles, principles and playbooks',
  });
