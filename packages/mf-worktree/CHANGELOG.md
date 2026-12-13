# Changelog

## 0.4.0

### Patch Changes

- Updated dependencies [[`8d3fe85`](https://github.com/montflow/montflow/commit/8d3fe8522b2cb4b0a313405ae68e98f159e9973a)]:
  - @montflow/cli@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [[`6e0f9ad`](https://github.com/montflow/montflow/commit/6e0f9ada284aefc1d4bb123dadaab9fc53a7b1b3), [`41a6d6e`](https://github.com/montflow/montflow/commit/41a6d6ee96cfab5f19b32f02684d96e740dc3979)]:
  - @montflow/cli@0.3.0

## 0.2.0

### Minor Changes

- [#92](https://github.com/montflow/montflow/pull/92) [`84dc8f2`](https://github.com/montflow/montflow/commit/84dc8f2230d74cbb4fdbbcb319fc5fc6d95b34db) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - New `mf worktree` domain hydrates a new git worktree from the main one. `mf worktree snatch` copies git-ignored local config (the mode roles and workspace files, plus `.agents/@montflow/worktree.json` paths and globs), runs `direnv allow` and the repo's declared setup steps, and marks the worktree trusted for Claude Code. The root `postinstall` runs it. `mf worktree verify` fails when that wiring is missing, and `mf worktree doctor --check` reports it without writing.

### Patch Changes

- Updated dependencies [[`3fb7f51`](https://github.com/montflow/montflow/commit/3fb7f51e3e36afcf5c06288314c07d6ec065e839), [`84dc8f2`](https://github.com/montflow/montflow/commit/84dc8f2230d74cbb4fdbbcb319fc5fc6d95b34db)]:
  - @montflow/cli@0.2.0

Releases: published to npm via changesets in the fixed @montflow/cli release group.
