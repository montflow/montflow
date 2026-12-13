# Changelog

## 1.0.0

### Major Changes

- [#117](https://github.com/montflow/montflow/pull/117) [`ced6d53`](https://github.com/montflow/montflow/commit/ced6d53ab26bb01b75d36f7ae0cc4a7fe76fc39d) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Move every repository setting into one typed `.agents/@montflow/config.json` and record installed artifacts in `.agents/@montflow/lock.json`.

  - **Breaking:** `.agents/@montflow/mode/workspace.json`, `.agents/@montflow/mode/roles.json`, and `.agents/@montflow/worktree.json` are no longer read. Their settings move to the `mode.workspace`, `mode.roles`, and `worktree` keys of `config.json`. A command fails while an old file exists. Follow [Upgrading to 1.0](https://github.com/montflow/montflow#upgrading-to-10).
  - `doctor` writes `lock.json` and reports each artifact as `managed`, `edited`, `orphan`, or `user`. Repair deletes an unedited orphan and never touches a `user` artifact.
  - **Breaking:** every `mf <domain> doctor` prints one record shape: `kind`, `name`, `status`, `state`, `detail`, and `target`. `mf prompts doctor` renames its `skill` field to `name`. `mf profiles doctor` now also lists its shipped skills.
  - `skills.include`, `skills.exclude`, and `skills.eject` in `config.json` choose the standalone skills to install. Selectors take names, globs, and `group:<name>`.
  - `mf setup` takes `--skills-include` and `--skills-exclude`, pins `@montflow/cli` in the root `package.json`, and warns when `flake.nix` has no `mf` command.
  - A global `mf` started inside a repository with a local `@montflow/cli` runs the local one.

## 0.4.0

### Minor Changes

- [#111](https://github.com/montflow/montflow/pull/111) [`8d3fe85`](https://github.com/montflow/montflow/commit/8d3fe8522b2cb4b0a313405ae68e98f159e9973a) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Add `mf setup` to install, configure, and verify Montflow from a Git repository. Use the terminal wizard or the noninteractive discovery, plan, and apply commands.

## 0.3.0

### Minor Changes

- [#103](https://github.com/montflow/montflow/pull/103) [`41a6d6e`](https://github.com/montflow/montflow/commit/41a6d6ee96cfab5f19b32f02684d96e740dc3979) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - New `mf wiki verify` mechanically checks wiki pages in the root `wiki/` and every `packages/*/wiki/`. It fails on a wiki with no `index.md`, an `index.md` that misses a page, a relative link that does not resolve, or a forbidden section such as Roadmap or Decisions. Read-only, non-zero on any finding.

### Patch Changes

- [#106](https://github.com/montflow/montflow/pull/106) [`6e0f9ad`](https://github.com/montflow/montflow/commit/6e0f9ada284aefc1d4bb123dadaab9fc53a7b1b3) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - `mf` now builds for Node and its bin starts with `#!/usr/bin/env node`, so `npx @montflow/cli` runs on Windows and other machines without Bun. `bunx @montflow/cli` still works.

## 0.2.0

### Minor Changes

- [#67](https://github.com/montflow/montflow/pull/67) [`3fb7f51`](https://github.com/montflow/montflow/commit/3fb7f51e3e36afcf5c06288314c07d6ec065e839) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Install `@montflow/cli` to get the unified `mf` command. Use `mf packages install <domain>` to install the domains you need.

  **Breaking:** The fixed-group domain packages no longer install standalone `mf-*` executables. Update scripts and hooks to use `mf <domain> <command>`, for example `mf skills verify` in place of `mf-skills verify`. For a checkout, use `bun run --cwd apps/cli cli <domain> <command>`. The private `model-fallback` domain remains available from a Montflow checkout.

  The output contract and the artifact payload library now live in this package, so the separate private `@montflow/cli` library is gone. The `mf` binary is unchanged.

  - Tree payloads may hold nested folders (a skill's `references/` and `scripts/`): files are keyed by `/`-separated paths, embedded, compared and installed with their directories
  - Manifest-driven payload support shared by every `mf-*` CLI: `PayloadManifest`, `loadManifest`, `namesOf`, `nameAt`, `entriesOf`, `expectedTarget`, and the five kinds `skill`, `profile`, `prompt`, `tier`, and `rigor`; `tier` is kept only so an older manifest still decodes and reads, and no package ships a tier payload
  - One compare/install engine (`runPayloadDoctor`) with report-only and repair modes, atomic writes, symlinked-tree blocking, and a coded fix for a payload that cannot be repaired; `PayloadDoctorResult` now carries `rigors` beside `skills`, `profiles`, `prompts`, and the legacy `tiers`
  - One embedded-payload generator (`generateEmbeddedPayload`) replacing the per-package copies, so a compiled binary keeps a working `doctor`
  - Doctor statuses are one vocabulary: `ok`/`missing`/`stale`/`mismatched`/`blocked` in check mode and `present`/`installed`/`repaired`/`blocked` in repair mode
  - Check mode performs no write and no directory creation; repair mode installs or rewrites a manifest-owned artifact and never deletes an unlisted file

- [#92](https://github.com/montflow/montflow/pull/92) [`84dc8f2`](https://github.com/montflow/montflow/commit/84dc8f2230d74cbb4fdbbcb319fc5fc6d95b34db) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - New `mf worktree` domain hydrates a new git worktree from the main one. `mf worktree snatch` copies git-ignored local config (the mode roles and workspace files, plus `.agents/@montflow/worktree.json` paths and globs), runs `direnv allow` and the repo's declared setup steps, and marks the worktree trusted for Claude Code. The root `postinstall` runs it. `mf worktree verify` fails when that wiring is missing, and `mf worktree doctor --check` reports it without writing.

Releases: published to npm via changesets in the fixed @montflow/cli release group.

## 0.1.0

### Minor Changes

- Initial release of `@montflow/cli` (`mf`), consolidating all 8 Montflow domain CLIs (`skills`, `prompts`, `profiles`, `references`, `principles`, `playbooks`, `mode`, `model-fallback`) behind a single binary with runtime lazy-loaded domain packages and `mf packages` management.
