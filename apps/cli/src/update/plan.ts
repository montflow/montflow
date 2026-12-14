import { Data, Match } from 'effect';
import { UpdateCheck } from '@montflow/version';
import { defineOutput, type Row } from '../modules/index.ts';
import type { PackageManager } from '../packages/engines.ts';
import { DOMAINS, type DomainId } from '../registry/domains.ts';

/** The packages that release together at one version: the CLI and every domain. */
const RELEASE_GROUP: ReadonlySet<string> = new Set([
  '@montflow/cli',
  ...DOMAINS.map((spec) => spec.packageName),
]);

export type Scope = 'local' | 'global';

/** Where a package is declared: a root package.json section, or the global install. */
export type Section = 'dependencies' | 'devDependencies' | 'global';

/** One installed `@montflow/*` package, as discovery found it. */
export interface InstalledPackage {
  readonly name: string;
  readonly section: Section;
  /** The package.json spec, or the installed version of a global package. */
  readonly spec: string;
}

/** What the update does to one package. `Bump` rewrites `prefix + from` to `prefix + to`. */
export type PackagePlan = Data.TaggedEnum<{
  Bump: {
    readonly name: string;
    readonly section: Section;
    readonly prefix: string;
    readonly from: string;
    readonly to: string;
  };
  Current: { readonly name: string; readonly section: Section; readonly version: string };
  Skipped: {
    readonly name: string;
    readonly section: Section;
    readonly spec: string;
    readonly reason: string;
  };
}>;

export const PackagePlan = Data.taggedEnum<PackagePlan>();

export interface UpdatePlan {
  readonly scope: Scope;
  readonly dir: string;
  readonly packageManager: PackageManager;
  readonly target: string;
  readonly packages: ReadonlyArray<PackagePlan>;
}

/** An exact version, or a `^`, `~`, `>=`, or `=` range on one. */
const VERSION_SPEC = /^(?<prefix>\^|~|>=|=)?(?<version>\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/u;

/** Specs that point at a checkout, not the registry. Never rewritten. */
const LOCAL_PROTOCOLS = ['workspace:', 'file:', 'link:'];

const planPackage = (pkg: InstalledPackage, target: string): PackagePlan => {
  const { name, section, spec } = pkg;
  const skip = (reason: string) => PackagePlan.Skipped({ name, section, spec, reason });

  if (!RELEASE_GROUP.has(name)) return skip('releases on its own version');

  const protocol = LOCAL_PROTOCOLS.find((candidate) => spec.startsWith(candidate));

  if (protocol !== undefined) return skip(`${protocol} spec, not a registry install`);

  const groups = VERSION_SPEC.exec(spec)?.groups;
  const from = groups?.version;

  if (from === undefined) return skip('spec is not a version or a ^, ~, or >= range');

  return from === target
    ? PackagePlan.Current({ name, section, version: from })
    : PackagePlan.Bump({ name, section, prefix: groups?.prefix ?? '', from, to: target });
};

/**
 * The update for every installed package: bump each release-group package to
 * `target`, keep the ones already there, and skip what is not a registry
 * install of the release group.
 */
export const planUpdate = (
  input: Omit<UpdatePlan, 'packages'> & {
    readonly installed: ReadonlyArray<InstalledPackage>;
  },
): UpdatePlan => ({
  scope: input.scope,
  dir: input.dir,
  packageManager: input.packageManager,
  target: input.target,
  packages: input.installed.map((pkg) => planPackage(pkg, input.target)),
});

export const bumps = (plan: UpdatePlan) => plan.packages.filter(PackagePlan.$is('Bump'));

/** The packages the update moves to the target: every package it does not skip. */
export const managed = (plan: UpdatePlan) =>
  plan.packages.filter((pkg) => !PackagePlan.$is('Skipped')(pkg));

const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');

/**
 * The root package.json text with every bumped spec set to its target. Every
 * other byte, the section and the range prefix included, stays as it was.
 */
export const rewriteManifest = (text: string, plan: UpdatePlan): string =>
  bumps(plan).reduce((current, pkg) => {
    const spec = new RegExp(
      `("${escapeRegExp(pkg.name)}"\\s*:\\s*)"${escapeRegExp(`${pkg.prefix}${pkg.from}`)}"`,
      'gu',
    );

    return current.replace(spec, `$1"${pkg.prefix}${pkg.to}"`);
  }, text);

/** The shared fields every domain's `doctor --json` record carries. */
export interface DoctorRecord {
  readonly kind: string;
  readonly name: string;
  readonly status: string;
  readonly state: string;
  readonly detail: string;
}

export type ArtifactChange = 'added' | 'updated' | 'removed' | 'kept';

export interface ArtifactOutcome {
  readonly kind: string;
  readonly name: string;
  readonly change: ArtifactChange;
  readonly detail: string;
}

/**
 * What one doctor record means for the update: `installed` is added,
 * `repaired` is updated, `removed` is removed, and an orphan doctor left in
 * place because it was edited locally is kept. Anything else changed nothing.
 */
export const classify = (record: DoctorRecord): ArtifactChange | undefined =>
  Match.value(record.status).pipe(
    Match.when('installed', (): ArtifactChange => 'added'),
    Match.when('repaired', (): ArtifactChange => 'updated'),
    Match.when('removed', (): ArtifactChange => 'removed'),
    Match.when(
      (status) => (status === 'ok' || status === 'present') && record.state === 'orphan',
      (): ArtifactChange => 'kept',
    ),
    Match.orElse(() => undefined),
  );

/** The artifact changes in a doctor's records. A record without a kind is a check, not an artifact. */
export const artifactOutcomes = (
  records: ReadonlyArray<DoctorRecord>,
): ReadonlyArray<ArtifactOutcome> =>
  records.flatMap((record) => {
    const change = record.kind === '' ? undefined : classify(record);

    return change === undefined
      ? []
      : [{ kind: record.kind, name: record.name, change, detail: record.detail }];
  });

/** One domain's doctor run. `failure` is set when it exited non-zero or printed unreadable records. */
export interface DoctorOutcome {
  readonly domain: DomainId;
  readonly artifacts: ReadonlyArray<ArtifactOutcome>;
  readonly failure?: { readonly message: string; readonly fix: string } | undefined;
}

export type UpdateResult = Data.TaggedEnum<{
  /** `--check`: the plan, nothing written. */
  Checked: { readonly plan: UpdatePlan };
  Applied: { readonly plan: UpdatePlan; readonly doctors: ReadonlyArray<DoctorOutcome> };
}>;

export const UpdateResult = Data.taggedEnum<UpdateResult>();

export const UPDATE_OUTPUT = defineOutput({
  record: { type: 'string', description: 'package, artifact, or summary.' },
  name: {
    type: 'string',
    description: 'Package or artifact name. On the summary, the scope: local or global.',
  },
  change: {
    type: 'string',
    description:
      'Package: planned (with --check), updated, current, or skipped. Artifact: added, updated, removed, or kept (edited locally). Summary: planned, updated, or current.',
  },
  from: {
    type: 'string',
    description: 'Version before the update. The spec of a skipped package.',
  },
  to: { type: 'string', description: 'Target version.' },
  kind: {
    type: 'string',
    description: 'Artifact kind: skill, profile, prompt, principle, playbook, or trait.',
  },
  detail: {
    type: 'string',
    description:
      'Package: its package.json section or global, or why it is skipped. Artifact: what doctor did. Summary: the counts.',
  },
});

type UpdateRow = Row<typeof UPDATE_OUTPUT>;

const packageRow = (pkg: PackagePlan, applied: boolean): UpdateRow => {
  const row = { record: 'package', name: pkg.name, kind: '' };

  return PackagePlan.$match(pkg, {
    Bump: ({ section, from, to }) => ({
      ...row,
      change: applied ? 'updated' : 'planned',
      from,
      to,
      detail: section,
    }),
    Current: ({ section, version }) => ({
      ...row,
      change: 'current',
      from: version,
      to: version,
      detail: section,
    }),
    Skipped: ({ spec, reason }) => ({
      ...row,
      change: 'skipped',
      from: spec,
      to: '',
      detail: reason,
    }),
  });
};

const artifactRow = (artifact: ArtifactOutcome): UpdateRow => ({
  record: 'artifact',
  name: artifact.name,
  change: artifact.change,
  from: '',
  to: '',
  kind: artifact.kind,
  detail: artifact.detail,
});

const versionsBefore = (plan: UpdatePlan): string =>
  [...new Set(managed(plan).map((pkg) => (PackagePlan.$is('Bump')(pkg) ? pkg.from : pkg.version)))]
    .toSorted(UpdateCheck.compareSemVer)
    .join(',');

const summaryRow = (
  plan: UpdatePlan,
  artifacts: ReadonlyArray<ArtifactOutcome>,
  applied: boolean,
): UpdateRow => {
  const count = (change: ArtifactChange) =>
    artifacts.filter((artifact) => artifact.change === change).length;

  const moved = bumps(plan).length > 0;

  return {
    record: 'summary',
    name: plan.scope,
    change: !moved ? 'current' : applied ? 'updated' : 'planned',
    from: versionsBefore(plan),
    to: plan.target,
    kind: '',
    detail: [
      `packages=${managed(plan).length}`,
      `added=${count('added')}`,
      `updated=${count('updated')}`,
      `removed=${count('removed')}`,
      `kept=${count('kept')}`,
    ].join(' '),
  };
};

/**
 * The report: one record per package, one per artifact a doctor changed or
 * kept, then the summary.
 */
export const reportRows = (result: UpdateResult): ReadonlyArray<UpdateRow> =>
  UpdateResult.$match(result, {
    Checked: ({ plan }) => [
      ...plan.packages.map((pkg) => packageRow(pkg, false)),
      summaryRow(plan, [], false),
    ],
    Applied: ({ plan, doctors }) => {
      const artifacts = doctors.flatMap((doctor) => doctor.artifacts);

      return [
        ...plan.packages.map((pkg) => packageRow(pkg, true)),
        ...artifacts.map(artifactRow),
        summaryRow(plan, artifacts, true),
      ];
    },
  });
