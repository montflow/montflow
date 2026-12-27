# Changelog

## 1.1.2

### Patch Changes

- Updated dependencies [[`61b7a54`](https://github.com/montflow/montflow/commit/61b7a54f52c486ab4a28c54ee78fc23c08639756)]:
  - @montflow/cli@1.1.2

## 1.1.1

### Patch Changes

- Updated dependencies [[`9cf0937`](https://github.com/montflow/montflow/commit/9cf0937172a97306d48193edbf89a7168d9c083e)]:
  - @montflow/cli@1.1.1

## 1.1.0

### Minor Changes

- [#130](https://github.com/montflow/montflow/pull/130) [`3adb816`](https://github.com/montflow/montflow/commit/3adb816ff4426b8691e5dda9cd8dad970cc9afb4) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - `doctor` now prunes installed copies of the artifacts in a package's `retired` list, including copies that `lock.json` does not list. A copy whose hash equals the `retired` entry's `hash` or its lock hash is unedited. Repair deletes it, and `doctor --check` reports it as `stale`. `doctor` keeps an edited copy as `state=orphan` with a warning that names the release and says to move the copy to your own artifact or delete it. That warning does not fail `--check`. A retired copy is no longer reported as `state=user`. The warning for any edited orphan now ends with "Move it to your own artifact or delete it".

### Patch Changes

- [#125](https://github.com/montflow/montflow/pull/125) [`acfe7a3`](https://github.com/montflow/montflow/commit/acfe7a3dcda60a21838d091c3395d1101ac800e3) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Each package now lists the artifacts it ships in `artifacts.json` under an `artifacts` key. The old name was `payload.json` with a `payloads` key. The published packages contain `artifacts.json` in place of `payload.json`. `doctor` installs the same artifacts as before.

- [#129](https://github.com/montflow/montflow/pull/129) [`641cfd8`](https://github.com/montflow/montflow/commit/641cfd800db089713c86b3f0207557087ce02bd4) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Each `artifacts.json` moves to schema 2 and holds a `retired` list: one entry with `kind`, `name`, `since`, and `hash` for each artifact that a past release shipped and a later release dropped. `loadManifest` rejects schema 1 and a malformed or duplicate `retired` entry. `mf-release:check` fails when an artifact leaves `artifacts` without a `retired` entry, and prints the entry to add.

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

### Patch Changes

- Updated dependencies [[`3fb7f51`](https://github.com/montflow/montflow/commit/3fb7f51e3e36afcf5c06288314c07d6ec065e839), [`84dc8f2`](https://github.com/montflow/montflow/commit/84dc8f2230d74cbb4fdbbcb319fc5fc6d95b34db)]:
  - @montflow/cli@0.2.0

## 0.1.0

### Minor Changes

- [#34](https://github.com/montflow/montflow/pull/34) [`7b643ac`](https://github.com/montflow/montflow/commit/7b643acc25250959b12d961f3bb09cb08c14a019) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - using-git-worktrees 1.6.0: bare-repo layout (worktrees always at `<root>/<branch>`), agents commit from inside the worktree, and open a herdr workspace for the new worktree when herdr is present.

### Patch Changes

- [#41](https://github.com/montflow/montflow/pull/41) [`c9ede22`](https://github.com/montflow/montflow/commit/c9ede22bc4b77a2e03508c844c42d18968bbba68) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Require the worktree audit and chat checks before cleanup. Verify worktree and branch removal before closing the herdr workspace. Reject broken playbook script paths.

  using-git-worktrees 1.6.1 points to the Worktree cleanup playbook for closing the herdr workspace after merge.

## Unreleased

### Added

- A montflow skill carrying `metadata.diverged: true` in its frontmatter is exempt from the full standard: `mf-skills verify` reports `✓ diverged`, the interactive menu hides `Transform to standard`, and the schema round-trips the flag. `Skill.hasMetadataFlag` is the single nested-frontmatter reader shared with sync's public/internal classification.
- `sync` leaves a **target** skill carrying `metadata.diverged: true` alone: it is reported `Skipped (diverged)` and never counted as drift, so a workspace can add a local rule to a synced skill without breaking `--check`. The source's flag keeps its verify meaning; only the target copy decides.

### Changed

- `sync` skips CLI-owned skills (any `skill` in a `packages/*/payload.json`), reported `skipped` with reason `cli-owned`: those install only through their CLI's `doctor`
- Skills renamed after the CLI: `mf-create-skills` → `mf-skills-create`, `mf-modify-skills` → `mf-skills-modify`; `syncing-skills` moved into the package as `mf-skills-sync`

## 0.0.2

### Patch Changes

- [#8](https://github.com/montflow/montflow/pull/8) [`f499e05`](https://github.com/montflow/montflow/commit/f499e05787abf1154d411836d68073c258ff8a49) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - First tracked release of the five `mf-*` CLIs. They are versioned and tagged
  together in one fixed group and are still never published to npm; the version
  exists so `mf-<cli> version` and the update check have something to compare.

Releases: published to npm via changesets in the fixed @montflow/cli release group.

## [Unreleased]

### Added

- `mf-skills sync`: copies every public skill from a source checkout into `<target>/.agents/skills/<name>/`, carrying each file in the skill directory (`SKILL.md`, `CHANGELOG.md`, `GATES.md`, and any other file present).
- `--source <path>` picks the source checkout, defaulting to the montflow checkout the package runs from; `--target <path>` picks the target workspace root, defaulting to the working directory.
- `--from` and `--dir` stay as aliases for `--source` and `--target`; the canonical flag wins when both are given.
- `--check` reports the same outcomes without writing and exits `1` on drift; `--verbose` also reports per-file outcomes.
- One shared sync engine behind both the `mf-skills sync` binary and the `/mf-skills sync` slash command — no domain rule lives in a front end, and refusals name the typeable form for that surface.
- Sync reports a `Synced`/`Checked <source> → <target>` header, groups skills as `Created`, `Updated`, `Unchanged`, and `Skipped`, omits empty groups, and ends with a compact count line plus a `✓ current.` or `✗ drift` verdict for `--check`. A `SKILL.md` with `metadata.internal: true` is skipped, reported with its reason, and never copied, while unrelated existing skills are left untouched.

### Changed

- **Breaking:** `mf-skills doctor` is manifest-driven (`payload.json`) and uses the shared `@montflow/payload` engine; a locally edited packaged skill is `stale` and repair overwrites it, while an unlisted skill is user data
- Doctor statuses are one vocabulary across packages: `ok`/`missing`/`stale`/`mismatched`/`blocked` in check mode and `present`/`installed`/`repaired`/`blocked` in repair mode
- `syncing-skills` is marked internal and is skipped by both doctor and sync, never installed into a workspace
