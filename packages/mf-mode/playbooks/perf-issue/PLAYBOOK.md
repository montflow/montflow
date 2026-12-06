---
name: perf-issue
description: "Trace a measured slowness and improve it against a baseline."
skills:
  - mf-mode-architect
  - mf-mode-benchmark-checklist
principles:
  - sequence-verifiable-units
playbooks:
  - opening-a-pr
---

# Perf issue

**You own the measurement story. Plan, review, verify the numbers.** Tie every fix to a measurement, don't read source instead of measuring.

1. Sync trunk first (`git fetch origin` and branch/worktree from current `origin/main`, or rebase the active branch onto `origin/main`), then create or link a tracking issue via `mf-mode issue create --title <title> --body <body>` or inspect an existing one with `mf-mode issue view <id>`. If `mf-mode` halts because no issue provider is configured, stop and ask the user to configure one; never run tracker CLIs directly.
2. Capture a baseline trace via the matching control skill. Vet the baseline, and each later number, with the **mf-mode-benchmark-checklist** skill.
3. Trace the code to ground hypotheses. Don't claim a perf ceiling without running it first.
   Try the performance mantras in order, cheapest first:
   1. Don't do it. Stop work whose result nothing uses rather than cheapening it.
   2. Do it, but don't do it again.
   3. Do it less.
   4. Do it later.
   5. Do it when they're not looking.
   6. Do it concurrently.
   7. Do it cheaper.

   When an earlier mantra meets the target, stop.
4. Plan the fix from the trace. If it crosses a function boundary, `mf-mode-architect` first. Delegate implementation to a subagent using the `perf-issue` role's model. Pick each subagent's reasoning level for the job, per the Subagents section. Review the diff. Capture a post-fix trace.
   Apply the **sequence-verifiable-units** principle skill, verifying each attempt before trying the next.
5. Parse and compare the artifacts (JSON to sqlite, diff). "Inconclusive" or wrong-surface is not a pass. Flag it.
6. Cite the measurement in the PR.
7. Run **Opening a PR**.

For sustained improvement against a metric rather than a one-off fix, use the Hillclimb playbook (`mf-mode playbooks show hillclimb`).

## Reply

baseline number, post-fix number, delta, artifact path.
