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

- [#137](https://github.com/montflow/montflow/pull/137) [`9cf0937`](https://github.com/montflow/montflow/commit/9cf0937172a97306d48193edbf89a7168d9c083e) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Make `mf traits evaluate`, backed by an `effect/ai` `DecisionModel`, the only trait check, retire `mf-traits-apply`, replace `mf traits show` in playbook footers with `mf traits evaluate`, add `traits.evaluate` config and `doctor --check` readiness, and fix `mf mode workspace` bootstrap step resolution with `Array.isArray(step)`.

- Updated dependencies [[`9cf0937`](https://github.com/montflow/montflow/commit/9cf0937172a97306d48193edbf89a7168d9c083e)]:
  - @montflow/cli@1.1.1

## 1.1.0

### Minor Changes

- [#130](https://github.com/montflow/montflow/pull/130) [`3adb816`](https://github.com/montflow/montflow/commit/3adb816ff4426b8691e5dda9cd8dad970cc9afb4) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - `doctor` now prunes installed copies of the artifacts in a package's `retired` list, including copies that `lock.json` does not list. A copy whose hash equals the `retired` entry's `hash` or its lock hash is unedited. Repair deletes it, and `doctor --check` reports it as `stale`. `doctor` keeps an edited copy as `state=orphan` with a warning that names the release and says to move the copy to your own artifact or delete it. That warning does not fail `--check`. A retired copy is no longer reported as `state=user`. The warning for any edited orphan now ends with "Move it to your own artifact or delete it".

- [#121](https://github.com/montflow/montflow/pull/121) [`5fa1f43`](https://github.com/montflow/montflow/commit/5fa1f43b7424a9671f405fe921c1dbc640c93d28) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Add optional repository traits with `mf packages install traits` and `mf traits doctor`. Teams can scan for recurring preferences, author and verify Markdown criteria with optional author and source attribution, review criteria for mechanical enforceability, apply a saved trait to a requested scope, and reference traits in playbooks. Mode can suggest a trait when work uncovers a recurring preference that calls for judgment. Mode skips trait loading when the package is absent.

  Montflow moves its idempotency guidance into the repository's `make-operations-idempotent` trait.

  Trait packs add a required `coding` pack and an optional `effect` pack. Setup records the Effect choice under `traits.pack`, and doctor reconciles the selected packs. Repositories can override a packaged trait with a same-named extension.

### Patch Changes

- [#125](https://github.com/montflow/montflow/pull/125) [`acfe7a3`](https://github.com/montflow/montflow/commit/acfe7a3dcda60a21838d091c3395d1101ac800e3) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Each package now lists the artifacts it ships in `artifacts.json` under an `artifacts` key. The old name was `payload.json` with a `payloads` key. The published packages contain `artifacts.json` in place of `payload.json`. `doctor` installs the same artifacts as before.

- [#129](https://github.com/montflow/montflow/pull/129) [`641cfd8`](https://github.com/montflow/montflow/commit/641cfd800db089713c86b3f0207557087ce02bd4) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Each `artifacts.json` moves to schema 2 and holds a `retired` list: one entry with `kind`, `name`, `since`, and `hash` for each artifact that a past release shipped and a later release dropped. `loadManifest` rejects schema 1 and a malformed or duplicate `retired` entry. `mf-release:check` fails when an artifact leaves `artifacts` without a `retired` entry, and prints the entry to add.

- [#127](https://github.com/montflow/montflow/pull/127) [`29dfb4b`](https://github.com/montflow/montflow/commit/29dfb4b4955e575e24d5d14f20e02a720d5af392) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - `mf setup` always writes a one-line CLI-first rule to `AGENTS.md` and updates an outdated rule in place. The rule uses `mf` when `flake.nix` defines that command, and otherwise `bun run mf` or `npm exec -- mf`. Setup leaves the text around the rule unchanged, and a rerun does not change the file. When `AGENTS.md` is a symlink to a file inside the repository, setup writes the rule to that file and keeps the link.

  `mf setup --check` reports whether `AGENTS.md` has the current rule without writing, and exits 1 when the rule is missing or stale.

  Setup no longer accepts `--agents-md`, and the wizard no longer asks about `AGENTS.md`. Remove the flag from scripts, because setup now rejects it as an unknown flag.

  The Mode skill lets agents reuse `mf` output within a task and rerun the command when the workspace or its artifacts change.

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

- [#107](https://github.com/montflow/montflow/pull/107) [`2a2ee7c`](https://github.com/montflow/montflow/commit/2a2ee7caaa930ac1f86c0d3449bb8db0946359ef) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Skills and playbooks now point at each other correctly.

  - New `figure-it-out` playbook holds the `/mf-mode-figure-it-out` procedure, and `refactoring` lists it under `playbooks:`.
  - The restored `session-pickup` playbook holds the `/mf-mode-recall` procedure and its capsule, threads, problems, next move contract.
  - `bug-fix` gains a **Failing test first** section with the `/mf-mode-tdd` procedure.
  - The three skills stay as short entries that run the playbook, so the slash commands start the same procedures.
  - `opening-a-pr` gains commit rules: stage by explicit path, derive the scope from the path, and never bypass a hook.
  - Frontmatter now lists what the bodies already name: `mf-mode-deslop` on `opening-a-pr` and `autopilot-full`, `mf-skills-create` and `mf-skills-modify` on `authoring-a-skill`, `opening-a-pr` on `autopilot-stack`, and `prototype` on `multi-phase-plan`.

### Patch Changes

- [#104](https://github.com/montflow/montflow/pull/104) [`a3485f6`](https://github.com/montflow/montflow/commit/a3485f66c59034dd7128acda32f5093708dcd210) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - The model can now invoke `mf-mode-typescript-best-practices`, `mf-mode-no-comments`, `mf-mode-deslop`, and `mf-mode-technical-writing` on its own. They no longer set `disable-model-invocation`, so Claude Code stops rejecting a model-initiated call with "cannot be used with Skill tool due to disable-model-invocation". Workflow skills such as `mf-mode`, `mf-mode-swarm`, and `mf-mode-arena` stay gated.

- Updated dependencies [[`6e0f9ad`](https://github.com/montflow/montflow/commit/6e0f9ada284aefc1d4bb123dadaab9fc53a7b1b3), [`41a6d6e`](https://github.com/montflow/montflow/commit/41a6d6ee96cfab5f19b32f02684d96e740dc3979)]:
  - @montflow/cli@0.3.0

## 0.2.0

### Minor Changes

- [#72](https://github.com/montflow/montflow/pull/72) [`98de9ec`](https://github.com/montflow/montflow/commit/98de9ecd08525f1146601c2f949d51d8c0f0b746) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - PR proof lives only in GitHub's attachment store. `mf-mode pr attach` is removed, along with the orphan `assets/<branch>` branch it pushed PDFs and failed image uploads to. Attach images and videos with `gh pr create --attach` or `gh pr edit --attach`, and keep the report PDF local. The opening-a-pr playbook checks the published body for leftover `./` paths and for `user-attachments` URLs that do not answer 200. The worktree-cleanup playbook archives a leftover assets branch to `refs/archive/<branch>` before deleting it. `mf-mode report` now prints a `next=` hint for `gh pr edit --attach`.

### Patch Changes

- [#65](https://github.com/montflow/montflow/pull/65) [`62a8fb2`](https://github.com/montflow/montflow/commit/62a8fb20943161057cd0e6f35c607db1ea9455ea) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - `mf mode workspace spawn` launches the agent harness by itself: the new `orchestrator` role's harness, model and effort, or the harness you run in when that role is unset, with the prompt as its first message. `--harness` names your harness when it cannot be detected. `--command` stays as a raw escape hatch. The dispatch-work and worktree-setup playbooks no longer pass `--command`.

- Updated dependencies [[`3fb7f51`](https://github.com/montflow/montflow/commit/3fb7f51e3e36afcf5c06288314c07d6ec065e839), [`84dc8f2`](https://github.com/montflow/montflow/commit/84dc8f2230d74cbb4fdbbcb319fc5fc6d95b34db)]:
  - @montflow/cli@0.2.0

## 0.1.0

### Minor Changes

- [#40](https://github.com/montflow/montflow/pull/40) [`b09b7ed`](https://github.com/montflow/montflow/commit/b09b7edfd915386363ae62f5cf3e8c1af85b05b1) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - mf-mode-deslop strips AI slop from the code a diff adds, before commit, in any harness. It removes narrating comments, guards the types already rule out, type escapes, one-caller wrappers, off-style code and debug leftovers, and keeps behavior. mf-mode, the opening-a-pr and autopilot-full playbooks, and mf-mode-help now point at it instead of the Cursor-only `/deslop` from cursor-team-kit.

- [#39](https://github.com/montflow/montflow/pull/39) [`bda56d5`](https://github.com/montflow/montflow/commit/bda56d57fc559f78eeb54273d02dfc2e7351ec20) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Extend or replace a shipped playbook or principle from your own repository. Put the file in `.agents/@montflow/mf-mode/extensions/playbooks/<name>/PLAYBOOK.md` or `.agents/@montflow/mf-mode/extensions/principles/<name>/PRINCIPLE.md` and commit it. Without `extends`, it replaces the shipped entry of the same name or adds a new one. With `extends: <name>`, `mf-mode playbooks show` prints the shipped entry with the extension's lists unioned in and its body under `## Local additions`. `show` prints a `source=` line first and `list` marks every entry that comes from an extension. `mf-mode verify` checks extensions to the same standard, and `doctor` never touches the extension store.

  Agents now read playbooks and principles only through `mf-mode playbooks show` and `mf-mode principles show`. A test fails any shipped skill that links a playbook or principle file instead.

- [#36](https://github.com/montflow/montflow/pull/36) [`4808706`](https://github.com/montflow/montflow/commit/4808706666b33fed9f8f4285f46a6cae22d02371) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Run reports and a PR body standard. `/mf-mode --observe` appends the run's phases, workers, CI, checks, friction and decisions to a JSONL trace (mf-mode-observe). `mf-mode report` renders the trace into a self-contained HTML report, a PNG of its summary and a PDF (mf-mode-report, `/mf-mode --report`). `mf-mode pr template` prints the PR body standard, `mf-mode pr check` holds a body to it before publishing, and `mf-mode pr attach` hosts screenshots and report files for the body's Proof section.

### Patch Changes

- [#37](https://github.com/montflow/montflow/pull/37) [`79333d8`](https://github.com/montflow/montflow/commit/79333d8c2431e3d82f3f64ac56ad30beb8a5b16a) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - The report's Paths diagram tells the run's story. The playbook heads a spine of the lead's steps in order, each with the skill or playbook it routed to, and each step lists the workers it spawned and the branches, PRs and commits they produced. mf-mode-observe asks for the attrs and refs the story reads: `skill` and `playbook` on `phase.start`, `playbook` and `skill` on `worker.start`, and produced refs on `phase.end` and `worker.end`. Old traces still render.

- [#41](https://github.com/montflow/montflow/pull/41) [`c9ede22`](https://github.com/montflow/montflow/commit/c9ede22bc4b77a2e03508c844c42d18968bbba68) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Require the worktree audit and chat checks before cleanup. Verify worktree and branch removal before closing the herdr workspace. Reject broken playbook script paths.

  using-git-worktrees 1.6.1 points to the Worktree cleanup playbook for closing the herdr workspace after merge.

Releases: published to npm via changesets in the fixed @montflow/cli release group.

## Unreleased

### Changed

- Renamed from `@montflow/feature` / `mf-feature` to `@montflow/mode` / `mf-mode`: the `mf-feature` and `mf-feature-*` skills are now `mf-mode` and `mf-mode-*`, the profiles `mf-mode-generic-worker` and `mf-mode-comment-sicko`, the roles file `.agents/@montflow/mode/roles.json` (move an existing `.agents/@montflow/feature/roles.json` there), and the harness override `MF_MODE_HARNESS`
- `@montflow/principles` and `@montflow/playbooks` are folded into this package: the `mf-principles` and `mf-playbooks` CLIs are now `mf-mode principles` and `mf-mode playbooks` (`list`, `show`, `verify`), and one `mf-mode doctor` installs the skills, profiles, principles and playbooks and one `mf-mode verify` checks the roles file, the principles and the playbooks

### Added

- `mf-feature doctor [--check]` installs the `mf-feature` and `mf-feature-*` skills and the `mf-feature-generic-worker` and `mf-feature-comment-sicko` profiles this package now ships
- The `mf-feature` CLI over the per-user `.agents/@montflow/feature/roles.json`: `roles [show]`, `roles set <role> --seat <spec>…`, `roles unset <role>`, `roles verify`, and `roles resolve <role>`, with agent-first `key=value` output plus `--human` and `--verbose`
- `roles verify` and `roles set` reject unknown roles and fields, several seats outside a panel, and any model or effort its harness does not run (`fable` under `codex`)
- `roles resolve` marks each seat `native`, `dispatch`, or `dropped` from the current harness, detected from the environment or given with `--harness`, and ends each line with the one next step
- `dispatch <role> --seat <n> --brief <file>` runs a dispatch seat headless (`claude -p`, `codex exec`, `opencode run`, `pi -p`) as a profile, `--read-only` or not, with `--dry-run` to print the command
