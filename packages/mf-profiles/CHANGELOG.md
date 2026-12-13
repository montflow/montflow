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

## 0.0.2

### Patch Changes

- [#8](https://github.com/montflow/montflow/pull/8) [`f499e05`](https://github.com/montflow/montflow/commit/f499e05787abf1154d411836d68073c258ff8a49) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - First tracked release of the five `mf-*` CLIs. They are versioned and tagged
  together in one fixed group and are still never published to npm; the version
  exists so `mf-<cli> version` and the update check have something to compare.
- Updated dependencies [[`f499e05`](https://github.com/montflow/montflow/commit/f499e05787abf1154d411836d68073c258ff8a49)]:
  - @montflow/skills@0.0.2

Releases: published to npm via changesets in the fixed @montflow/cli release group.

## Unreleased

### Changed

- Profiles renamed after the CLI: `bookkeeper` → `mf-profiles-bookkeeper`, and likewise for the five reviewers
- Ships `mf-profiles-create` and `mf-profiles-modify` (formerly the root `mf-create-profiles` and `mf-modify-profiles`) through `doctor`

### Added

- `mf-feature-generic-worker` and `mf-feature-comment-sicko` moved to `@montflow/feature`, which ships and installs them
- The six spec-role profiles (`spec-appraiser`, `spec-bookkeeper`, `spec-creation-orchestrator`, `spec-execution-orchestrator`, `spec-sizing-orchestrator`, `spec-worker`) ship as installed `profile` payload and are repaired by `mf-profiles doctor`
- `mf-profiles doctor` reads `payload.json` and checks or repairs every declared profile; `doctor --check` is report-only and `mf-profiles:check` ends with it
- Initial tracked release of the `mf-profiles` CLI.

### Changed

- The official gate has one owner: the worker runs scoped checks and records them, and the orchestrator runs `mf-specs gate run` once per task at completion and the repo-wide gate once per phase boundary; any `GATES.md` stage is the orchestrator's to execute
- Steering reaches a worker through the dispatch and its receipt; the worker also reads the phase `BOARD.md` and its own `MAILBOX.md` at start and again before the receipt, while `mail` remains orchestrator-only
- The execution orchestrator dispatches the full ready set in one concurrent pass, bounded by `depends-on` and the workspace in-flight limit, and runs phase-shared verification once through the scheduler instead of once per worker
- The appraiser and creation orchestrator name each phase's independent tasks and shared checks, so a serial phase is stated with a reason instead of being the default
- **Breaking:** a spec-role profile in the store is manifest-owned payload; a local edit is `stale` and repair overwrites it. An unlisted profile in the same store is user data and is never deleted
- Every shipped profile speaks the v2 vocabulary: tier loading, phase directories, derived locks, `claim` status transitions, `gate run`, `mail`, and no hand-written state
- The execution orchestrator calls `mf-specs review decide` after every round and names the `minor-deferred` closure and authorized overflow; it no longer counts rounds or severities
- The execution orchestrator names the orchestrator-only verbs; the worker and bookkeeper name only the verbs they may call
- The worker and execution-orchestrator profiles carry the lean execution contract: the worker reads only the phase `## Execution Brief` plus its `TASK.md`/`GATES.md` and scoped source (never a broad grep over generated payloads or lockfiles), keeps its `MEMORY.md` at or under 80 lines with full logs in `/tmp`, and the official gate runs once per task while the repo-wide gate runs once per phase boundary
- Review rework is one batched fixer attempt and one re-review per round, keyed off `mf-specs review decide`; one-fixer-per-finding dispatch is gone
- Both profiles and the `spec-execute` prompt state **step economy**: batch independent reads and writes in one turn, write whole files instead of chains of small edits, verify once at the end, never re-read what was just written; the repo-wide gate runs only at the phase boundary and never for a task `## Completion` item

### Fixed

- A `skills:` reference resolves only to a store directory containing `SKILL.md`, so an empty directory no longer counts as an installed skill
- `/mf-profiles-cli verify --strict` parses the flag instead of treating it as a profile name, and the flag reaches `verifyAll`
