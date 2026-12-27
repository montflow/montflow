# Changelog

## 1.1.2

### Patch Changes

- Updated dependencies [[`61b7a54`](https://github.com/montflow/montflow/commit/61b7a54f52c486ab4a28c54ee78fc23c08639756)]:
  - @montflow/cli@1.1.2
  - @montflow/skills@1.1.2

## 1.1.1

### Patch Changes

- Updated dependencies [[`9cf0937`](https://github.com/montflow/montflow/commit/9cf0937172a97306d48193edbf89a7168d9c083e)]:
  - @montflow/cli@1.1.1
  - @montflow/skills@1.1.1

## 1.1.0

### Minor Changes

- [#130](https://github.com/montflow/montflow/pull/130) [`3adb816`](https://github.com/montflow/montflow/commit/3adb816ff4426b8691e5dda9cd8dad970cc9afb4) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - `doctor` now prunes installed copies of the artifacts in a package's `retired` list, including copies that `lock.json` does not list. A copy whose hash equals the `retired` entry's `hash` or its lock hash is unedited. Repair deletes it, and `doctor --check` reports it as `stale`. `doctor` keeps an edited copy as `state=orphan` with a warning that names the release and says to move the copy to your own artifact or delete it. That warning does not fail `--check`. A retired copy is no longer reported as `state=user`. The warning for any edited orphan now ends with "Move it to your own artifact or delete it".

### Patch Changes

- [#125](https://github.com/montflow/montflow/pull/125) [`acfe7a3`](https://github.com/montflow/montflow/commit/acfe7a3dcda60a21838d091c3395d1101ac800e3) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Each package now lists the artifacts it ships in `artifacts.json` under an `artifacts` key. The old name was `payload.json` with a `payloads` key. The published packages contain `artifacts.json` in place of `payload.json`. `doctor` installs the same artifacts as before.

- [#129](https://github.com/montflow/montflow/pull/129) [`641cfd8`](https://github.com/montflow/montflow/commit/641cfd800db089713c86b3f0207557087ce02bd4) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Each `artifacts.json` moves to schema 2 and holds a `retired` list: one entry with `kind`, `name`, `since`, and `hash` for each artifact that a past release shipped and a later release dropped. `loadManifest` rejects schema 1 and a malformed or duplicate `retired` entry. `mf-release:check` fails when an artifact leaves `artifacts` without a `retired` entry, and prints the entry to add.

- Updated dependencies [[`acfe7a3`](https://github.com/montflow/montflow/commit/acfe7a3dcda60a21838d091c3395d1101ac800e3), [`3adb816`](https://github.com/montflow/montflow/commit/3adb816ff4426b8691e5dda9cd8dad970cc9afb4), [`b65e996`](https://github.com/montflow/montflow/commit/b65e996677d79429d49dcc01d7edc4421b757a55), [`6188f5d`](https://github.com/montflow/montflow/commit/6188f5d5f42a8c05811e12abbb7d41ff6ea0d53b), [`5fa1f43`](https://github.com/montflow/montflow/commit/5fa1f43b7424a9671f405fe921c1dbc640c93d28), [`641cfd8`](https://github.com/montflow/montflow/commit/641cfd800db089713c86b3f0207557087ce02bd4), [`29dfb4b`](https://github.com/montflow/montflow/commit/29dfb4b4955e575e24d5d14f20e02a720d5af392)]:
  - @montflow/cli@1.1.0
  - @montflow/skills@1.1.0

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
  - @montflow/skills@1.0.0

## 0.4.0

### Patch Changes

- Updated dependencies [[`8d3fe85`](https://github.com/montflow/montflow/commit/8d3fe8522b2cb4b0a313405ae68e98f159e9973a)]:
  - @montflow/cli@0.4.0
  - @montflow/skills@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [[`6e0f9ad`](https://github.com/montflow/montflow/commit/6e0f9ada284aefc1d4bb123dadaab9fc53a7b1b3), [`41a6d6e`](https://github.com/montflow/montflow/commit/41a6d6ee96cfab5f19b32f02684d96e740dc3979)]:
  - @montflow/cli@0.3.0
  - @montflow/skills@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [[`3fb7f51`](https://github.com/montflow/montflow/commit/3fb7f51e3e36afcf5c06288314c07d6ec065e839), [`84dc8f2`](https://github.com/montflow/montflow/commit/84dc8f2230d74cbb4fdbbcb319fc5fc6d95b34db)]:
  - @montflow/cli@0.2.0
  - @montflow/skills@0.2.0

## 0.1.0

### Patch Changes

- Updated dependencies [[`c9ede22`](https://github.com/montflow/montflow/commit/c9ede22bc4b77a2e03508c844c42d18968bbba68), [`7b643ac`](https://github.com/montflow/montflow/commit/7b643acc25250959b12d961f3bb09cb08c14a019)]:
  - @montflow/skills@0.1.0

## Unreleased

### Changed

- **Breaking:** the clone now lives at `.agents/@montflow/references/<slug>/source`; `doctor` no longer creates `.agents/references` or its `.gitkeep`, and the ignore rule is `.agents/@montflow/references/*/source`. `remove --keep-clone` keeps that directory and drops only `REFERENCE.md`, so it is no longer a registered entry.
- Skills renamed after the CLI: `mf-add-reference` → `mf-references-add`, `mf-find-reference` → `mf-references-find`

### Added

- `add` adopts an existing clone at `.agents/references/<slug>` whose `origin` is the same URL, pinning it at its HEAD (or `--ref`) instead of refusing, so a workspace can register the checkout it was bootstrapped from
- `mf-references doctor` reads `payload.json` and checks or repairs the two reference skills; `doctor --check` is report-only and `mf-references:check` ends with it
- `mf-references update` gains `--ref <commit|tag|branch>` (pin a target, validated against the remote, and refresh), `--latest` (drop the `ref:` pin and follow the tracked branch), and `--wizard` (interactive prompt, or a bare TTY `update <name>`); a `--ref`/`--latest`/`--wizard` run prints the `REFERENCE.md` change as a diff and leaves it uncommitted
- `status`/`verify` and the renderers surface the tracking-vs-pinned distinction: a branch `ref:` is `tracking <branch>`, a commit/tag is `pinned to <sha7>` (full 40-hex with `--verbose`); `list --verbose` shows `ref=branch:main` vs `ref=commit:abc1234`

### Changed

- **Breaking:** the doctor is manifest-driven and uses the shared `@montflow/payload` engine; a locally edited packaged skill is `stale` and repair overwrites it, while an unlisted skill is user data
- **Breaking:** scaffolding checks remain package-specific, but payload results now report the shared statuses `ok`/`missing`/`stale`/`mismatched`/`blocked` (check) and `present`/`installed`/`repaired`/`blocked` (repair)
- `mf-references doctor` never deletes an unlisted skill and reports a blocked payload with its own coded fix

## 0.0.2

### Patch Changes

- [#8](https://github.com/montflow/montflow/pull/8) [`f499e05`](https://github.com/montflow/montflow/commit/f499e05787abf1154d411836d68073c258ff8a49) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - First tracked release of the five `mf-*` CLIs. They are versioned and tagged
  together in one fixed group and are still never published to npm; the version
  exists so `mf-<cli> version` and the update check have something to compare.

- [#9](https://github.com/montflow/montflow/pull/9) [`881bf8b`](https://github.com/montflow/montflow/commit/881bf8bab68d825e9f99f9cb62a5679b28257de0) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Add `@montflow/references`: the committed `.agents/@montflow/references/<slug>/REFERENCE.md` registry, the `mf-references` CLI (`doctor`, `list`, `show`, `verify`, `add`, `update`, `sync`, `status`, `remove`), the `/mf-references` slash command, the `reference_add` / `reference_find` tools, and the `montflow-add-reference` / `montflow-find-reference` skills. The 14 rows of the old registry table are migrated to store entries, and the retired generic `adding-references` / `finding-references` skills are replaced.

- Updated dependencies [[`f499e05`](https://github.com/montflow/montflow/commit/f499e05787abf1154d411836d68073c258ff8a49)]:
  - @montflow/skills@0.0.2

## [0.0.1] - 2026-10-29

### Added

- Initial release: the committed reference store, `mf-references` CLI, the `/mf-references` slash command, `reference_add` / `reference_find`, and the two packaged skills.

Releases: published to npm via changesets in the fixed @montflow/cli release group.
