# montflow

## Response Style

- Always respond using the `i-have-adhd` skill
  (`.agents/skills/i-have-adhd/SKILL.md`) — every turn, every task. Skip it only
  when the user explicitly says not to (e.g. "don't use i-have-adhd", "skip the
  ADHD style").

## Language

TypeScript, Effect v4

## Package Manager

bun@1.3.13 — lockfile is source of truth

## Commands

- install: `bun install`
- test: `turbo test`
- typecheck: `turbo ts:check`
- lint: `turbo lint:check` / `turbo lint:fix`
- format: `bun run fmt:check` / `bun run fmt:fix`
- verify all mf artifacts/invariants: `bun run mf-check`
- verify release metadata (fixed version, tags, changelogs): `bun run mf-release:check`
- pack plugins for Git install: `bun run pack:plugins`
- regenerate README banners: `bun run mf-banners`
- set montflow up in another repo: `mf setup --dir <repo>` (README "Installation")
- gate (full): `bun run mf-gate`
- gate (fast, no test suite): `bun run mf-gate:fast`
- install pre-push hook: `bun run hooks:install`

Script names follow `[tool]:[action]`: `mf-<tool>:check` runs one tool
(`mf-prompts:check`, `mf-skills:check`), the generic gates are `fmt:check`,
`lint:check`, and `ts:check`, `mf-check` runs every mf scope, and
the full and fast gates are `mf-gate` and `mf-gate:fast`.

## Tools

The unified CLI is `mf` (`@montflow/cli`; repo-local fallback: `bun run --cwd apps/cli cli <command>`). The output contract and artifact payload library ship in the same package (`apps/cli`).

| CLI | Description |
| --- | --- |
| `mf` | Unified CLI entry point: `version`, `packages [list\|status\|install\|remove]`, and `update`, plus every domain command below. |
| `mf packages` | Optional domain package management: `list`, `status`, `install`, and `remove`. |
| `mf update` | Move every installed `@montflow/*` package to one version, then run each artifact domain's doctor with the newly installed `mf`: `--to <version>`, `--check` (plan only), and `--global`. |
| `mf skills` | Skill store truth: `verify`, `doctor`, `list`, and `show`. |
| `mf prompts` | Prompt store truth: `verify`, `doctor`, `list`, and `show`. |
| `mf profiles` | Profile store truth: `verify`, `doctor`, `list`, and `show`. |
| `mf references` | Reference store truth: `verify`, `doctor`, `list`, `show`, `add`, `update`, and `sync`. |
| `mf traits` | Optional repo preferences in `.agents/traits/<name>.md`. Use `list`, `show`, `verify`, `create`, and `modify`. Doctor manages the packaged trait skills. |
| `mf principles` | Principle store truth: `list`, `show` (takes `<a,b>` to read several), and `verify`. Write extensions with `create` and `modify`. |
| `mf playbooks` | Playbook store truth: `list`, `show` (takes `<a,b>` to read several, with required-context footer), and `verify`. Write extensions with `create` and `modify`. |
| `mf mode` | The mf-mode package: `doctor`, `verify` (roles and workspace config), `roles [show\|set\|unset\|verify\|resolve]`, `workspace [open\|spawn\|close\|bootstrap\|resolve\|verify]`, `issue [create\|view\|resolve]`, `dispatch`, `report` (run trace to HTML, PNG and PDF), and `pr [template\|check]` (the PR body standard). |
| `mf worktree` | Hydrate git worktrees: `snatch` (copy git-ignored local config from the main worktree, run bootstrap), `verify`, and `doctor` (with `--check`) for the root `postinstall` wiring. |
| `mf wiki` | Mechanically verify wiki pages in `wiki/` and `packages/*/wiki/`: `verify`. Read-only. |

Every `mf` command prints per the [output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md).

When designing or reviewing retryable state-changing operations in this repo,
load the criterion with `mf traits show make-operations-idempotent --dir "$PWD"`.

## Verification

- Always verify via package.json scripts. Never invoke tool binaries directly
  (`node_modules/.bin/*`, `bunx`, `npx`) — e.g. never run `vitest`, `oxlint`,
  `oxfmt`, or `tsc` by hand.
- Always scope verification to the working area. Never run repo-wide checks when
  you touched one package. This rule is unconditional: whole-store forms
  (`mf-<domain>:check`, `mf-check`, `mf-gate`) run only when the change spans
  scopes, at the final gate, or when the user asks for them.
  - package scope: `turbo <task> --filter=<package>` from the root, or
    `bun run --cwd <pkg-path> <script>` (e.g. `bun run --cwd packages/core test`).
  - single artifact: the owning package's CLI in its single-artifact form with
    `--dir $PWD` (`mf <domain> verify <name>`).
  - single test file: `bun run --cwd <pkg-path> test -- <path-to-test-file>`
    (vitest treats the positional arg as a filename filter).
  - lint/format are package-scoped by design (`oxlint .`, `oxfmt .` cover the
    whole package) — scope them with `--filter` / `--cwd`, never by running
    the root `turbo` task unfiltered when only one package changed.
  - typecheck (`ts:check`) is whole-project by nature (`tsc -p`) — scope it to
    the affected package(s) via `--filter`, not the entire repo.

## Shipped artifacts

- Shipped artifacts are package payload declared in each package's
  `artifacts.json` (`skill`, `profile`, `prompt`, `principle`, `playbook`). `mf <domain> doctor
  --check` reports without writing; `mf <domain> doctor` repairs; `bun run mf-doctor`
  repairs every payload package. A manifest-owned file edited locally is
  `stale` and repair overwrites it; a file in the same store that neither
  `artifacts` nor `retired` lists is user data and is never deleted.
- Each `source` in `artifacts.json` is the kind's package directory plus the
  name, such as `skills/<name>` or `traits/<name>.md`. `bun run
  mf-manifests:check` fails on a missing or undeclared source, a retired
  source still on disk, a source that package.json `files` leaves out, and a
  stale `embedded-payload.generated.ts`.
- Each `artifacts.json` also holds a `retired` list. It has one entry
  (`kind`, `name`, `since`, `hash`) for each artifact that a past release
  shipped and a later release dropped. To stop shipping an artifact:
  1. Remove its entry from `artifacts`.
  2. Run `bun run mf-release:check`. It fails and prints the `retired` entry
     to add, with the hash of the copy that the last release shipped.
  3. Paste that entry into `retired`.
  4. Set `since` to the first release that does not ship the artifact. The
     printed value is the next patch version.

  `retired` only grows. Do not change or remove an entry that a release
  shipped. To ship a retired artifact again, move it back to `artifacts` and
  remove its `retired` entry.

  Doctor also prunes installed copies of `retired` artifacts, including
  copies that `lock.json` does not list. A copy is unedited when its hash
  equals the entry's `hash` or its lock hash. Repair deletes an unedited copy,
  and `--check` reports it as `stale`. Doctor keeps an edited copy and prints
  a warning that names the `since` release. That warning does not fail
  `--check`.
- Playbooks and principles: change one through the extension store,
  `.agents/@montflow/playbooks/extensions/<name>/` or
  `.agents/@montflow/principles/extensions/<name>/`, never the shipped copy.
  The consumer owns and commits it; doctor never touches it and `.gitignore`
  never ignores it. Agents write one with `mf <playbooks|principles>
  create|modify <name>` and read both only through `mf playbooks show <a,b>` /
  `mf principles show <a,b>`, which resolve the extension first.
- Source of truth is `packages/mf-<cli>/`. The installed copies under
  `.agents/` are git-ignored (generated block in `.gitignore`: `bun run
  mf-ignore`, checked by `mf-ignore:check`) and filled by `postinstall`
  (`mf-doctor`). Edit the package source, never the copy.
- Repo config lives in `.agents/@montflow/config.json` (one key per domain:
  `skills`, `mode.roles`, `mode.workspace`, `worktree`), typed by the Effect
  Schemas in `apps/cli/src/config/`. `.agents/@montflow/lock.json` records
  what doctor and `mf skills sync` installed (`managed | edited | orphan |
  user`). Commit both; only doctor and sync write the lock. Regenerate
  `apps/cli/config.schema.json` with `bun run --cwd apps/cli config-schema`.
- Name every CLI-owned artifact after its CLI: `mf-<cli>-<name>`
  (`mf-skills-create`, `mf-profiles-bookkeeper`). Standalone skills in
  `.agents/skills/` must work without any CLI.

## Verification gate

- `bun run mf-gate` is the repo-wide gate: `lint:check`, `fmt:check`,
  `ts:check`, `turbo test`, then every `mf-check` scope. CI runs `.github/workflows/verify.yml` on
  pull requests, merge queue entries, and manual dispatch. The
  workflow installs and builds once, saves the resulting workspace as an
  artifact, then fans out `Lint`, `Format`, `Typecheck`, `Montflow checks`
  (`bun run mf-check`), and the sharded `Testing` matrix (`1/3`, `2/3`, `3/3`).
- `mf-gate:fast` drops the test suite. The Lefthook
  `pre-push` hook runs it; install once per clone with
  `bun run hooks:install`, bypass with `git push --no-verify` or `LEFTHOOK=0`.
- No commit carries a `Co-authored-by:` trailer, with no opt-out: the Lefthook
  `commit-msg` hook rejects one locally, and the `Commit messages` job in
  `verify.yml` (`packages/mf-mode/scripts/commit-check.ts --range`) fails any
  pull request or merge group that holds one.
- Utility verifies, each runnable alone: `mf-release:check`,
  `mf-skills:check`, `mf-prompts:check`, `mf-profiles:check`,
  `mf-references:check`,
  `mf-principles:check`, `mf-playbooks:check`, `mf-mode:check`,
  `mf-manifests:check`, `mf-banners:check`.
  `mf-manifests:check` holds each `artifacts.json` to its package's files,
  its package.json `files`, and its committed embed. The others verify
  release metadata (CLI versions, fixed group, tags, changelogs, and
  `retired` entries against each package's last release tag)
  and this repo's own artifacts (`.agents/skills`, `.agents/@montflow/prompts`,
  `.agents/@montflow/profiles`, `.agents/@montflow/references`,
  `.agents/@montflow/principles`,
  `.agents/@montflow/playbooks`) plus the `artifacts.json` manifest of every
  package that ships one. Each artifact family runs its `doctor --check`
  (report-only) and fails on drift; `bun run mf-doctor` is the repair path for
  every payload package. `mf-banners:check` fails when a README banner
  (`assets/banners/<key>.svg`) drifts from `scripts/banners.ts`, when
  `assets/banners/` holds a file the registry does not write, or when a README
  does not embed its banner with alt text.
- `release.yml` runs only on pushes to `main` and runs only the `release` job
  (changesets Version Packages PR creation or npm publish); verification runs on
  PRs and merge queue entries in `verify.yml`.

## Skills

- `.agents/skills/` — discovered by scanning this directory
