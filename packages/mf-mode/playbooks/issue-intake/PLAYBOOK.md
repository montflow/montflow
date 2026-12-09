---
name: issue-intake
kind: primitive
description: "Inspect or create a tracking issue via mf mode issue and classify the target execution playbook."
---

# Issue intake

**You own the tracking record and task classification.** Bind the work to a real issue before implementation starts.

1. Sync trunk first (`git fetch origin`) when starting fresh work so branch and issue context reflect current `origin/<trunk>`.
2. Bind to a tracking issue through `mf mode issue view` or `mf mode issue create` ([output contract](https://github.com/montflow/montflow/blob/main/packages/mf-cli/CONTRACT.md)):
   - If the request names an existing issue id, inspect it with `mf mode issue view <id> --fields title,body,labels,state` to read its `title`, `body`, `labels`, and `state` fields.
   - If no issue exists yet, create one with `mf mode issue create --title "<title>" --body "<body>"` capturing the goal, scope, and acceptance criteria.
   - If the command exits 1 with `error: HALT:` on stderr because no issue provider is configured, stop and recommend configuring `workspace.json` with **mf-mode-workspace-configuration-setup**. Never run tracker CLIs directly.
3. Classify the task type into its target execution playbook:
   - `feature` — new or changed behavior built from a named data shape
   - `bug-fix` — defect to reproduce, root-cause, and fix with runtime evidence
   - `refactoring` — behavior-preserving structural change
   - `perf-issue` — measured slowness to trace and improve against a baseline
   - `visual-parity` — pixel-exact UI equivalence against a baseline
   - `hillclimb` — sustained, iterative improvement of one metric against a target

## Reply

the issue id and URL, the classified execution playbook, and any missing context or halt reason.
