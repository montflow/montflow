---
name: worktree-setup
kind: primitive
description: "Create a clean git worktree and branch off trunk, bootstrap dependencies, and surface it via mf mode workspace open."
---

# Worktree setup

**You own the isolated workspace.** Symmetric pair to **Worktree cleanup**. Leave a clean, bootstrapped worktree surfaced in the configured workspace provider.

1. Fetch trunk (`git fetch origin`) and choose a worktree type (`feat`, `fix`, `refactor`, etc.) and validated workspace name (`<slug>` or `<issue-number>/<slug>`).
2. Create and surface the worktree in one step via `mf mode workspace open --name <name> --type <type>` ([output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md)) (or `mf mode workspace spawn --name <name> --type <type>` to also launch the harness of `senior-researcher` when set, else `orchestrator`). `mf-mode` creates `<repo>/<type>/<issue>-<slug>` off `origin/<trunk>`, runs configured `worktree.bootstrap` steps inside `worktree.shell` when set, and opens the workspace through the configured provider. Never invoke terminal-multiplexer CLIs directly.
   - Preview with `--dry-run` first when unsure of the target.
   - If the worktree already exists and needs setup re-run, execute `mf mode workspace bootstrap --cwd <path>`.
   - If the command exits 1 with `error: HALT:` on stderr because no workspace configuration exists, stop and recommend walking through setup with **mf-mode-workspace-configuration-setup**.

## Reply

the worktree path, branch name, base commit, bootstrap status, and the surfaced workspace id or provider message.
