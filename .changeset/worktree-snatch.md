---
"@montflow/cli": minor
"@montflow/worktree": minor
---

New `mf worktree` domain hydrates a new git worktree from the main one. `mf worktree snatch` copies git-ignored local config (the mode roles and workspace files, plus `.agents/@montflow/worktree.json` paths and globs), runs `direnv allow` and the repo's declared setup steps, and marks the worktree trusted for Claude Code. The root `postinstall` runs it. `mf worktree verify` fails when that wiring is missing, and `mf worktree doctor --check` reports it without writing.
