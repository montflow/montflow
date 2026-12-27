# Changelog

## 1.1.2

### Patch Changes

- Updated dependencies [[`61b7a54`](https://github.com/montflow/montflow/commit/61b7a54f52c486ab4a28c54ee78fc23c08639756)]:
  - @montflow/cli@1.1.2

## 1.1.1

### Patch Changes

- [#137](https://github.com/montflow/montflow/pull/137) [`9cf0937`](https://github.com/montflow/montflow/commit/9cf0937172a97306d48193edbf89a7168d9c083e) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Make `mf traits evaluate`, backed by an `effect/ai` `DecisionModel`, the only trait check, retire `mf-traits-apply`, replace `mf traits show` in playbook footers with `mf traits evaluate`, add `traits.evaluate` config and `doctor --check` readiness, and fix `mf mode workspace` bootstrap step resolution with `Array.isArray(step)`.

- Updated dependencies [[`9cf0937`](https://github.com/montflow/montflow/commit/9cf0937172a97306d48193edbf89a7168d9c083e)]:
  - @montflow/cli@1.1.1

## 1.1.0

### Minor Changes

- [#128](https://github.com/montflow/montflow/pull/128) [`190f5a2`](https://github.com/montflow/montflow/commit/190f5a2a27039e0b3037f9370d339d24f8251635) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Add `mf principles create|modify` and `mf playbooks create|modify` so agents write repository extensions through the CLI instead of editing files by path. `create` writes a new extension and refuses a name the extension store already holds. `modify` replaces the supplied fields of an existing extension and keeps the rest. Both commands verify the resolved document before they write, write nothing when it has an error, and never change the shipped store. Running `modify` again with the same values leaves the file unchanged.

- [#121](https://github.com/montflow/montflow/pull/121) [`5fa1f43`](https://github.com/montflow/montflow/commit/5fa1f43b7424a9671f405fe921c1dbc640c93d28) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Add optional repository traits with `mf packages install traits` and `mf traits doctor`. Teams can scan for recurring preferences, author and verify Markdown criteria with optional author and source attribution, review criteria for mechanical enforceability, apply a saved trait to a requested scope, and reference traits in playbooks. Mode can suggest a trait when work uncovers a recurring preference that calls for judgment. Mode skips trait loading when the package is absent.

  Montflow moves its idempotency guidance into the repository's `make-operations-idempotent` trait.

  Trait packs add a required `coding` pack and an optional `effect` pack. Setup records the Effect choice under `traits.pack`, and doctor reconciles the selected packs. Repositories can override a packaged trait with a same-named extension.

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

### Minor Changes

- [#107](https://github.com/montflow/montflow/pull/107) [`1162595`](https://github.com/montflow/montflow/commit/1162595b568e19ec7567ab2e4b979d4bebf42ad9) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - `mf playbooks show` now prints one required-context footer for the whole playbook tree. It names every descendant playbook, not only the direct children, and it unions `skills:` and `principles:` across the tree. Each skill gets a `Run: mf skills show <name>` line. The walk resolves each child through the extension store. A cycle that an extension creates prints a warning in the footer instead of looping. The new `--deep` flag appends each descendant body after its parent, and `--skip <a,b>` leaves out playbooks already in context and marks them skipped. Both flags also work on the `mf playbooks <names>` shorthand.

### Patch Changes

- Updated dependencies [[`6e0f9ad`](https://github.com/montflow/montflow/commit/6e0f9ada284aefc1d4bb123dadaab9fc53a7b1b3), [`41a6d6e`](https://github.com/montflow/montflow/commit/41a6d6ee96cfab5f19b32f02684d96e740dc3979)]:
  - @montflow/cli@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [[`3fb7f51`](https://github.com/montflow/montflow/commit/3fb7f51e3e36afcf5c06288314c07d6ec065e839), [`84dc8f2`](https://github.com/montflow/montflow/commit/84dc8f2230d74cbb4fdbbcb319fc5fc6d95b34db)]:
  - @montflow/cli@0.2.0

## 0.0.2

### Minor Changes

- Initial standalone `@montflow/playbooks` package and `mf-playbooks` CLI: `list`, `show <names>` (and positional `mf-playbooks <names>` shorthand with comma-separated batch reads, body-only output, and required-context footer), `verify` (with optional `kind`, DAG cycle detection for `playbooks:`, and lazy principles-store verification), and `version`.
- Extension store lives at `.agents/@montflow/playbooks/extensions`; scanning `.agents/@montflow/playbooks` and `.agents/@montflow/principles` skips the reserved `extensions` directory.

Releases: published to npm via changesets in the fixed @montflow/cli release group.
