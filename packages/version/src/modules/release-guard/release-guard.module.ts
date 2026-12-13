/** The CLI and domain packages that share one version and one fixed group. */
export const CLIS = [
  '@montflow/cli',
  '@montflow/skills',
  '@montflow/prompts',
  '@montflow/profiles',
  '@montflow/references',
  '@montflow/principles',
  '@montflow/playbooks',
  '@montflow/mode',
  '@montflow/worktree',
  '@montflow/wiki',
  '@montflow/traits',
] as const;

/** Repo-relative directory for each package in the fixed release group. */
export const packageDir = (name: string): string =>
  name === '@montflow/cli' ? 'apps/cli' : `packages/mf-${name.replace('@montflow/', '')}`;

/** Sentence every release-group CHANGELOG must carry about the publish model. */
export const CHANGELOG_MARKER =
  'Releases: published to npm via changesets in the fixed @montflow/cli release group';
