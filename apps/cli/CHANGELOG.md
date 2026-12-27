# Changelog

## 1.1.2

### Patch Changes

- [#143](https://github.com/montflow/montflow/pull/143) [`61b7a54`](https://github.com/montflow/montflow/commit/61b7a54f52c486ab4a28c54ee78fc23c08639756) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - - Install domain packages as dev dependencies in `mf setup --apply`.
  - Launch local Herdr agents through Core so shell startup cannot swallow the kickoff.
  - Trust new worktrees in Antigravity when its user settings already exist.

## 1.1.1

### Patch Changes

- [#137](https://github.com/montflow/montflow/pull/137) [`9cf0937`](https://github.com/montflow/montflow/commit/9cf0937172a97306d48193edbf89a7168d9c083e) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Make `mf traits evaluate`, backed by an `effect/ai` `DecisionModel`, the only trait check, retire `mf-traits-apply`, replace `mf traits show` in playbook footers with `mf traits evaluate`, add `traits.evaluate` config and `doctor --check` readiness, and fix `mf mode workspace` bootstrap step resolution with `Array.isArray(step)`.

## 1.1.0

### Minor Changes

- [#130](https://github.com/montflow/montflow/pull/130) [`3adb816`](https://github.com/montflow/montflow/commit/3adb816ff4426b8691e5dda9cd8dad970cc9afb4) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - `doctor` now prunes installed copies of the artifacts in a package's `retired` list, including copies that `lock.json` does not list. A copy whose hash equals the `retired` entry's `hash` or its lock hash is unedited. Repair deletes it, and `doctor --check` reports it as `stale`. `doctor` keeps an edited copy as `state=orphan` with a warning that names the release and says to move the copy to your own artifact or delete it. That warning does not fail `--check`. A retired copy is no longer reported as `state=user`. The warning for any edited orphan now ends with "Move it to your own artifact or delete it".

- [#133](https://github.com/montflow/montflow/pull/133) [`6188f5d`](https://github.com/montflow/montflow/commit/6188f5d5f42a8c05811e12abbb7d41ff6ea0d53b) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Add `mf update`. It moves every installed `@montflow/*` package to one version, the latest `@montflow/cli` on npm unless `--to <version>` names one. It rewrites each spec in the root `package.json` in place, keeping its section and range prefix, and runs one install with the detected package manager, or one global add with `--global`. Then it runs `mf <domain> doctor` with the newly installed `mf` for each domain that ships an `artifacts.json`, and prints one record per package, one per artifact that doctor added, updated, removed, or kept, and a summary. `--check` prints the plan and writes nothing. A failed install restores `package.json` and exits 1. `workspace:`, `file:`, and `link:` specs and packages outside the release group are skipped. `mf update` always runs in the CLI you start, so a repository that pins an older `@montflow/cli` can run `npx @montflow/cli@latest update`. `bun run mf-cli-reference` now also writes `apps/cli/CLI.md` for the core commands.

- [#121](https://github.com/montflow/montflow/pull/121) [`5fa1f43`](https://github.com/montflow/montflow/commit/5fa1f43b7424a9671f405fe921c1dbc640c93d28) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Add optional repository traits with `mf packages install traits` and `mf traits doctor`. Teams can scan for recurring preferences, author and verify Markdown criteria with optional author and source attribution, review criteria for mechanical enforceability, apply a saved trait to a requested scope, and reference traits in playbooks. Mode can suggest a trait when work uncovers a recurring preference that calls for judgment. Mode skips trait loading when the package is absent.

  Montflow moves its idempotency guidance into the repository's `make-operations-idempotent` trait.

  Trait packs add a required `coding` pack and an optional `effect` pack. Setup records the Effect choice under `traits.pack`, and doctor reconciles the selected packs. Repositories can override a packaged trait with a same-named extension.

- [#127](https://github.com/montflow/montflow/pull/127) [`29dfb4b`](https://github.com/montflow/montflow/commit/29dfb4b4955e575e24d5d14f20e02a720d5af392) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - `mf setup` always writes a one-line CLI-first rule to `AGENTS.md` and updates an outdated rule in place. The rule uses `mf` when `flake.nix` defines that command, and otherwise `bun run mf` or `npm exec -- mf`. Setup leaves the text around the rule unchanged, and a rerun does not change the file. When `AGENTS.md` is a symlink to a file inside the repository, setup writes the rule to that file and keeps the link.

  `mf setup --check` reports whether `AGENTS.md` has the current rule without writing, and exits 1 when the rule is missing or stale.

  Setup no longer accepts `--agents-md`, and the wizard no longer asks about `AGENTS.md`. Remove the flag from scripts, because setup now rejects it as an unknown flag.

  The Mode skill lets agents reuse `mf` output within a task and rerun the command when the workspace or its artifacts change.

### Patch Changes

- [#125](https://github.com/montflow/montflow/pull/125) [`acfe7a3`](https://github.com/montflow/montflow/commit/acfe7a3dcda60a21838d091c3395d1101ac800e3) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Each package now lists the artifacts it ships in `artifacts.json` under an `artifacts` key. The old name was `payload.json` with a `payloads` key. The published packages contain `artifacts.json` in place of `payload.json`. `doctor` installs the same artifacts as before.

- [#134](https://github.com/montflow/montflow/pull/134) [`b65e996`](https://github.com/montflow/montflow/commit/b65e996677d79429d49dcc01d7edc4421b757a55) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - `loadManifest` now rejects an `artifacts.json` entry whose `source` is not the kind's package directory plus the artifact name: `skills/<name>`, `profiles/<name>`, `principles/<name>`, `playbooks/<name>`, `prompts/<name>.json`, or `traits/<name>.md`. The new `SOURCE_ROOT` table and `expectedSource` export hold the rule.

- [#129](https://github.com/montflow/montflow/pull/129) [`641cfd8`](https://github.com/montflow/montflow/commit/641cfd800db089713c86b3f0207557087ce02bd4) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Each `artifacts.json` moves to schema 2 and holds a `retired` list: one entry with `kind`, `name`, `since`, and `hash` for each artifact that a past release shipped and a later release dropped. `loadManifest` rejects schema 1 and a malformed or duplicate `retired` entry. `mf-release:check` fails when an artifact leaves `artifacts` without a `retired` entry, and prints the entry to add.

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
