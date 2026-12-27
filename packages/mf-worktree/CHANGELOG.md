# Changelog

## 1.1.2

### Patch Changes

- [#143](https://github.com/montflow/montflow/pull/143) [`61b7a54`](https://github.com/montflow/montflow/commit/61b7a54f52c486ab4a28c54ee78fc23c08639756) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - - Install domain packages as dev dependencies in `mf setup --apply`.
  - Launch local Herdr agents through Core so shell startup cannot swallow the kickoff.
  - Trust new worktrees in Antigravity when its user settings already exist.
- Updated dependencies [[`61b7a54`](https://github.com/montflow/montflow/commit/61b7a54f52c486ab4a28c54ee78fc23c08639756)]:
  - @montflow/cli@1.1.2

## 1.1.1

### Patch Changes

- Updated dependencies [[`9cf0937`](https://github.com/montflow/montflow/commit/9cf0937172a97306d48193edbf89a7168d9c083e)]:
  - @montflow/cli@1.1.1

## 1.1.0

### Patch Changes

- Updated dependencies [[`acfe7a3`](https://github.com/montflow/montflow/commit/acfe7a3dcda60a21838d091c3395d1101ac800e3), [`3adb816`](https://github.com/montflow/montflow/commit/3adb816ff4426b8691e5dda9cd8dad970cc9afb4), [`b65e996`](https://github.com/montflow/montflow/commit/b65e996677d79429d49dcc01d7edc4421b757a55), [`6188f5d`](https://github.com/montflow/montflow/commit/6188f5d5f42a8c05811e12abbb7d41ff6ea0d53b), [`5fa1f43`](https://github.com/montflow/montflow/commit/5fa1f43b7424a9671f405fe921c1dbc640c93d28), [`641cfd8`](https://github.com/montflow/montflow/commit/641cfd800db089713c86b3f0207557087ce02bd4), [`29dfb4b`](https://github.com/montflow/montflow/commit/29dfb4b4955e575e24d5d14f20e02a720d5af392)]:
  - @montflow/cli@1.1.0

## 1.0.0

### Major Changes

- [#117](https://github.com/montflow/montflow/pull/117) [`ced6d53`](https://github.com/montflow/montflow/commit/ced6d53ab26bb01b75d36f7ae0cc4a7fe76fc39d) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Move every repository setting into one typed `.agents/@montflow/config.json` and record installed artifacts in `.agents/@montflow/lock.json`.

  - **Breaking:** `.agents/@montflow/mode/workspace.json`, `.agents/@montflow/mode/roles.json`, and `.agents/@montflow/worktree.json` are no longer read. Their settings move to the `mode.workspace`, `mode.roles`, and `worktree` keys of `config.json`. A command fails while an old file exists. Follow [Upgrading to 1.0](https://github.com/montflow/montflow#upgrading-to-10).
  - `doctor` writes `lock.json` and reports each artifact as `managed`, `edited`, `orphan`, or `user`. Repair deletes an unedited orphan and never touches a `user` artifact.
  - **Breaking:** every `mf <domain> doctor` prints one record shape: `kind`, `name`, `status`, `state`, `detail`, and `target`. `mf prompts doctor` renames its `skill` field to `name`. `mf profiles doctor` now also lists its shipped skills.
  - `skills.include`, `skills.exclude`, and `skills.eject` in `config.json` choose the standalone skills to install. Selectors take names, globs, and `group:<name>`.
  - `mf setup` takes `--skills-include` and `--skills-exclude`, pins `@montflow/cli` in the root `package.json`, and warns when `flake.nix` has no `mf` command.
  - A global `mf` started inside a repository with a local `@montflow/cli` runs the local one.

### Patch Changes

- Updated dependencies [[`ced6d53`](https://github.com/montflow/montflow/commit/ced6d53ab26bb01b75d36f7ae0cc4a7fe76fc39d)]:
  - @montflow/cli@1.0.0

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
