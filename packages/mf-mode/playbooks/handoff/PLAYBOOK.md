---
name: handoff
kind: entry
description: "Package the current session's goal, findings, decisions, and branch context into a crisp handoff brief and dispatch a fresh worktree session."
playbooks:
  - dispatch-work
---

# Handoff

**You own a clean baton pass.** Triggered by `/mf-mode handoff`. Compress what this session learned into a self-contained brief and hand it to a fresh worktree session.

1. Distill the current session into a crisp handoff brief:
   - **Goal.** One sentence stating what the operator wants done and how to tell it is done.
   - **Findings.** Concrete facts verified in this session (file paths, symbols, measurements, root causes). Skip raw dumps.
   - **Decisions and constraints.** Choices already settled, paths ruled out, and any operator gates.
   - **Next step.** The exact starting point for the receiving session.
2. Check working-tree and branch state (`git status --porcelain`, current branch, commits ahead of trunk):
   - If uncommitted edits or local commits should travel with the handoff, commit a clean checkpoint on a named branch and record the branch name and commit SHA in the brief.
   - If the current tree is clean or scratch-only, note that the receiving session starts fresh off trunk.
3. Run **Dispatch work** (`mf playbooks show dispatch-work`, [output contract](https://github.com/montflow/montflow/blob/main/packages/mf-cli/CONTRACT.md)), passing the handoff brief (and any checkpoint branch/SHA) into the kickoff prompt so the fresh worktree session loads `/mf-mode`, binds to the tracking issue, and executes the target playbook with full context.

## Reply

the handoff brief summary, any checkpoint branch and SHA, the tracking issue id, the new worktree path and branch, and the spawned session confirmation.
