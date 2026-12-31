---
name: dispatch-work
kind: entry
description: "Intake an issue, create and surface a clean worktree, and launch a fresh session for any work type."
playbooks:
  - issue-intake
  - worktree-setup
---

# Dispatch work

**You own the launch.** Set up the issue, the isolated worktree, and a clean kickoff so a fresh session executes the task end to end.

1. Run **Issue intake** (`mf playbooks show issue-intake`, [output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md)) to inspect or create the tracking issue and classify the target execution playbook (`feature`, `bug-fix`, `refactoring`, `perf-issue`, `visual-parity`, `hillclimb`, or another matching execution playbook).
2. Run **Worktree setup** (`mf playbooks show worktree-setup`) to create the branch and worktree off trunk, bootstrap dependencies if needed, and surface it via `mf mode workspace open`.
3. Launch a fresh session in the new worktree via `mf mode workspace spawn --name <name> --cwd <path> --prompt "<kickoff>"`. Spawn launches the `senior-researcher` role's harness when set, else the `orchestrator` role's harness when set, else the harness you run in, with the kickoff as its first prompt, so never pass `--command`. If it cannot tell which harness you run in, rerun it with `--harness` naming yours. Never invoke terminal-multiplexer or harness CLIs directly. If `mf-mode` exits 1 with `error: HALT:` on stderr because no workspace provider is configured, stop and ask the user to configure `workspace.json` (see **mf-mode-workspace-provider**).
   - The `<kickoff>` prompt must state the goal, tell the new session to load `/mf-mode`, bind to `<issue-id>`, and run `mf playbooks show <target-playbook>`.
   - Include any handoff brief, constraints, or already-gathered findings so the spawned session starts without redoing intake.

## Reply

the issue id and URL, the target execution playbook, the worktree path and branch, and the spawned workspace id or command confirmation.
