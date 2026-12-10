export type DomainId =
  | 'skills'
  | 'prompts'
  | 'profiles'
  | 'references'
  | 'principles'
  | 'playbooks'
  | 'mode'
  | 'model-fallback'
  | 'worktree'
  | 'wiki';

export interface DomainSpec {
  readonly id: DomainId;
  readonly packageName: string;
  readonly description: string;
  readonly checkoutOnly?: true;
}

export const DOMAINS: ReadonlyArray<DomainSpec> = [
  {
    id: 'skills',
    packageName: '@montflow/skills',
    description: 'Inspect, verify, sync, and manage workspace skills in .agents/skills.',
  },
  {
    id: 'prompts',
    packageName: '@montflow/prompts',
    description: 'Inspect, verify, and render prompt templates in .agents/@montflow/prompts.',
  },
  {
    id: 'profiles',
    packageName: '@montflow/profiles',
    description: 'Inspect, verify, and manage agent profiles in .agents/@montflow/profiles.',
  },
  {
    id: 'references',
    packageName: '@montflow/references',
    description: 'Register, materialize, and verify third-party reference clones.',
  },
  {
    id: 'principles',
    packageName: '@montflow/principles',
    description: 'Inspect, batch-read, and verify principles in .agents/@montflow/principles.',
  },
  {
    id: 'playbooks',
    packageName: '@montflow/playbooks',
    description: 'Inspect, batch-read, and verify playbooks in .agents/@montflow/playbooks.',
  },
  {
    id: 'mode',
    packageName: '@montflow/mode',
    description: 'Roles, dispatch, workspace and issue providers, run reports, and PR checks.',
  },
  {
    id: 'worktree',
    packageName: '@montflow/worktree',
    description: 'Hydrate git worktrees: copy local config from the main worktree and bootstrap.',
  },
  {
    id: 'wiki',
    packageName: '@montflow/wiki',
    description: 'Mechanically verify wiki pages in the root wiki/ and every packages/*/wiki/.',
  },
  {
    id: 'model-fallback',
    packageName: '@montflow/model-fallback',
    checkoutOnly: true,
    description: 'Show, set, and verify model fallback chains for this workspace.',
  },
];

export const INSTALLABLE_DOMAINS = DOMAINS.filter((spec) => !spec.checkoutOnly);

export const DOMAIN_BY_ID: ReadonlyMap<DomainId, DomainSpec> = new Map(
  DOMAINS.map((spec) => [spec.id, spec]),
);

const DOMAIN_BY_PACKAGE: ReadonlyMap<string, DomainSpec> = new Map(
  DOMAINS.map((spec) => [spec.packageName, spec]),
);

/**
 * Resolve either a short domain id (`skills`) or its scoped package name
 * (`@montflow/skills`) to its `DomainSpec`.
 */
export const resolveDomain = (input: string): DomainSpec | undefined => {
  const trimmed = input.trim();

  if (trimmed === '') return undefined;
  const byPackage = DOMAIN_BY_PACKAGE.get(trimmed);

  if (byPackage !== undefined) return byPackage;

  return DOMAINS.find((spec) => spec.id === trimmed);
};
