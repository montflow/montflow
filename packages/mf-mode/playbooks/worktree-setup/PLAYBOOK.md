---
name: worktree-setup
kind: primitive
description: "Create a clean git worktree and branch off trunk, bootstrap dependencies, and surface it via mf-mode workspace open."
---

# Worktree setup

**You own the isolated workspace.** Symmetric pair to **Worktree cleanup**. Leave a clean, bootstrapped worktree surfaced in the configured workspace provider.

1. Fetch trunk (`git fetch origin`) and pick a branch name matching the work type off `origin/<trunk>`: `feat/<slug>`, `fix/<slug>`, or `refactor/<slug>` (or `<type>/<slug>` for other scopes).
2. Create the worktree off `origin/<trunk>` with `git worktree add -b <branch> <path> origin/<trunk>`. Keep unrelated work out of it and verify `git status --porcelain` is clean.
3. Bootstrap dependencies in `<path>` when the repository requires an install or build step before checks can run (for example `bun install`). Skip if the worktree already resolves dependencies cleanly.
4. Surface the worktree through the configured workspace provider via `mf-mode workspace open --cwd <path> --label <branch>`. Never invoke terminal-multiplexer CLIs directly.
   - Preview with `--dry-run` first when unsure of the target.
   - If `mf-mode` halts with `HALT:` because no workspace provider is configured, stop and ask the user to configure `workspace.json` (see **mf-mode-workspace-provider**).

## Reply

the worktree path, branch name, base commit, bootstrap status, and the surfaced workspace id or provider message.
