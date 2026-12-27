---
name: planning-git-commits
description: Creates a commit plan with conventional commits based on file paths. Use when the user wants to push or commit changes to git.
id: 508488c5515645f2
author: Daniel Montilla
version: 2.0.1
license: MIT
dependencies:
  - executing-skills
groups:
  - git
  - workflow
---

# When To Use

Use when the user asks to commit, push, or stage changes to git.

> **Prerequisite**: Load the [executing-skills](../executing-skills/SKILL.md) skill before running this pipeline. It governs how skills are loaded, executed, and verified.

# Pipeline

## 0. Check Repository State

Before planning, run `git status --porcelain` and validate:

- **Merge conflicts**: If any files show `UU` status (unmerged), abort and tell the user to resolve conflicts before committing.
- **Detached HEAD**: If `git symbolic-ref -q HEAD` fails (detached HEAD), warn the user and confirm before proceeding.
- **Staged changes**: Check `git diff --cached --stat`. Leave staged changes outside the plan in the index. If another writer has staged changes to a planned file, resolve ownership before committing that file.
- **No changes**: If there are no changes (tracked, untracked, or staged), inform the user and stop.

## 1. Identify Files

If the user didn't specify which files to commit, ask which files should be included. Expand directories and patterns to exact file paths before presenting the plan. Include both paths of a rename.

## 2. Create Plan

Analyze the specified files and group them by:
- Package or app they belong to (for conventional commit scope)
- Logical grouping of related changes

### Commit Message Format

Use conventional commits with scope in parentheses derived from file paths:

| Type | Format | Example |
|------|--------|---------|
| Feature | `feat(scope): message` | `feat(web): add new component` |
| Fix | `fix(scope): message` | `fix(api): resolve endpoint error` |
| Chore | `chore(scope): message` | `chore(db): add migration` |
| Docs | `docs(scope): message` | `docs: update README` |
| Refactor | `refactor(scope): message` | `refactor(core): extract helper` |
| Test | `test(scope): message` | `test(api): add unit tests` |
| Style | `style(scope): message` | `style(web): format code` |
| Perf | `perf(scope): message` | `perf(db): optimize query` |
| Build | `build(scope): message` | `build(deps): upgrade effect` |
| CI | `ci(scope): message` | `ci: update workflow` |

Derive scope from file paths using these rules:

1. **Package/app directory**: If the path starts with `packages/<name>/`, `apps/<name>/`, `services/<name>/`, or `tools/<name>/`, use `<name>` as the scope. Example: `packages/api/src/index.ts` → `api`, `apps/web/pages/index.tsx` → `web`.
2. **Top-level directory**: For files not under a recognized prefix, use the top-level directory name. Example: `.github/workflows/ci.yml` → `ci`, `docs/architecture.md` → `docs`.
3. **Root files**: Files at the repository root (e.g., `turbo.json`, `package.json`, `README.md`) get no scope.
4. **Multiple scopes in one commit group**: If grouped files span multiple scopes, use the most common scope or no scope if evenly split.

### Message Quality

The commit message after the colon must be an imperative, present-tense description of what the change does (e.g., `add input validation`, not `added validation` or `fix`). Minimum 3 words, maximum 72 characters for the subject line.

### Breaking Changes

If a commit includes a breaking API or behavioral change, append `!` after the scope (e.g., `feat(api)!: drop v1 endpoint`). Optionally include a `BREAKING CHANGE:` footer describing the migration path.

## 3. Present Plan

Show the plan in this format:

```
## Commit Plan

### Commit 1: feat(api): add input validation
**Files:**
- packages/api/src/validators/input.ts
- packages/api/src/routes/validate.ts

### Commit 2: fix(web): correct button alignment
**Files:**
- apps/web/components/button.tsx
- apps/web/styles/button.css
```

Keep each commit focused on a single logical change. Large commits should be split and the user asked for approval.

Then ask for confirmation.

## 4. Execute After Confirmation

Wait for explicit user approval ("yes", "go ahead", "execute", "do it") before running git commands.

### Stage New Files

Stage each new file in the plan with `git --literal-pathspecs add -- <new-file>` so Git can commit it by path. Already tracked files can go straight into the commit command.

### Commit

Review the working-tree contents of each planned path. Run `git --literal-pathspecs commit --only -m '<subject>' -- <file1> <file2>` with the exact paths from the plan. Git takes those paths from the working tree and leaves other staged paths in the index. For a multi-line message, add `-m '<body>'` before `--`. Quote the message and each path for the shell.

Every commit runs the repository's hooks, `commit-msg` included. A `commit-msg` hook needs the message, so no check run ahead of time can stand in for it.

### Error Handling

- **A hook fails**: fix the cause with the project's own tooling where possible (e.g. `fmt:fix`, `lint:fix`). Review the fixed files and retry with the same path list. Correct the message if the commit message hook rejects it.
- **Any other failure** (empty commit, staged conflicts, or a hook failure you cannot fix): report the full error output to the user, show current `git status`, and ask how to proceed.

## 5. Push (Optional)

After a successful commit, ask the user if they want to push. If yes:

1. Determine the remote and branch: run `git rev-parse --abbrev-ref @{upstream}` to get the upstream tracking branch. If no upstream is configured, default to `origin` and the current branch name from `git rev-parse --abbrev-ref HEAD`.
2. Confirm with the user before pushing, especially if the remote is shared.
3. Run `git push <remote> <branch>`.
4. If push fails (diverged history, rejected, auth failure), report the error output and ask the user how to proceed. Do NOT force-push without explicit user consent.

# Rules

- NEVER commit without explicit user confirmation
- NEVER amend pushed commits
- NEVER use `--author` flag or `Co-authored-by` trailers
- NEVER bypass a hook: no `--no-verify` or `-n` on `git commit`, no `--no-verify` on `git push`, no `LEFTHOOK=0`, and no overriding `core.hooksPath`
- On hook failure, fix the cause with the project's own tooling and retry with the same path list.
- Group files logically with descriptive messages
- Always use conventional commit format with appropriate scope
- Stage new files by exact path. Use `--literal-pathspecs` and place paths after `--`.
- Commit only the planned paths with `git --literal-pathspecs commit --only -m '<subject>' -- <paths>`. In a shared worktree, a plain commit includes other writers' staged files.
- On a commit failure you cannot fix, report the error and ask the user
- On successful commit, ask the user if they want to push the changes before exiting

# Reference

- **Pre-flight checks**: see `## 0. Check Repository State`.
- **Hook failures**: see `## 4. Execute After Confirmation` → `### Error Handling`.
- **Commit types and scope rules**: see `## 2. Create Plan`.
- **Executor skill**: [executing-skills](../executing-skills/SKILL.md).
