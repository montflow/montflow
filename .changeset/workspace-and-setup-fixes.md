---
'@montflow/cli': patch
'@montflow/mode': patch
'@montflow/worktree': patch
---

- Install domain packages as dev dependencies in `mf setup --apply`.
- Launch local Herdr agents through Core so shell startup cannot swallow the kickoff.
- Trust new worktrees in Antigravity when its user settings already exist.
