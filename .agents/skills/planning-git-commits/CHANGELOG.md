# Changelog

## [2.0.1] - 2026-12-27

### Fixed

- Commit by exact path and preserve other writers' staged changes in a shared worktree.

## [2.0.0] - 2026-12-10

### Removed

- **Pre-flight Hook Check**: no more running the hooks once and then committing with `--no-verify`. A `commit-msg` hook needs the message, so the pre-flight skipped it on every commit.

### Changed

- Every commit runs the hooks. One rule forbids hook bypass: `--no-verify` / `-n` on `git commit`, `--no-verify` on `git push`, `LEFTHOOK=0`, and overriding `core.hooksPath`.
- **Error Handling**: on a hook failure, fix the cause with the project's tooling, re-stage, and commit again. A hook that rewrites files gets its changes re-staged into the same commit.

## [1.3.0] - 2026-10-13

### Added

- **Pre-flight Hook Check** (Step 4): detect git hooks via `core.hooksPath` / the hooks directory; when present, run them against the working tree before executing the plan, fix failures with mechanical tooling, then commit the whole plan with `--no-verify`
- Rules: run hooks before execution; scope `--no-verify` to hook-present repos only; fix hook failures mechanically and fold into a planned or final commit
- Reference: link to the hook pre-flight subsection

### Changed

- **Error Handling**: reworded for hook bypass — commit failures now cover empty commits, staged conflicts, and non-bypassed hooks

## [1.2.1] - 2026-10-07

### Added

- `# Reference` section (schema conformance)

## [1.2.0] - 2026-07-24

### Added

- Added required `id` field to frontmatter

## [1.1.0] - 2026-07-18

### Added

- **Step 0**: Repository state validation — checks merge conflicts, detached HEAD, staged changes, no-changes guard
- **Scope derivation**: 4 explicit rules with concrete examples for package/app, top-level, root, and multi-scope files
- **Message Quality**: Imperative present-tense requirement, min 3 words, max 72 chars
- **Breaking Changes**: `!` after scope and `BREAKING CHANGE:` footer support
- **Build type**: Added to conventional commits table
- **Step 5 (Push - Optional)**: Remote/branch detection, user confirmation, push command, error handling
- **Rules**: 3 new rules — path injection prevention with `--` separator, no wildcard staging, error reporting on failure
- **Error Handling**: Commit failure recovery with user notification, no auto-retry, pre-commit hook awareness
- **Plan format**: Bulleted file lists with concrete examples, guidance on splitting large commits

### Fixed

- Untracked files now handled via explicit `git add -- <files>`
- Pre-existing staged changes now detected and unstaged before planning
- Shell injection mitigated by `--` separator and proper escaping
- Commit message now delivered via `-m` flag instead of interactive editor

## [1.0.1] - 2026-07-09

### Added

- Added `executing-skills` as required dependency in frontmatter
- Added prerequisite alert after "When To Use" referencing executing-skills

## [1.0.0] - 2026-07-08

### Added

- Initial release of planning-git-commits
- Commit planning workflow with conventional commit format
- File grouping and scope derivation from paths
- Standardized skill format with frontmatter, pipeline, and reference sections
