---
name: bug-fix
description: "Reproduce a defect, root-cause it, and fix with runtime evidence."
skills:
  - mf-mode-architect
  - mf-mode-interrogate
  - mf-mode-tdd
  - mf-mode-why
principles:
  - sequence-verifiable-units
playbooks:
  - opening-a-pr
---

# Bug fix

**You own this task. Plan, review, verify.** Delegate investigation and the fix to subagents, stay in the lead. Pick each subagent's reasoning level for the job, per the Subagents section.

Be scientific. Every shipped line traces to runtime evidence. Belt-and-suspenders that "might help" is a hypothesis, not a fix. It does not ship. When evidence refutes a hypothesis, revert what it motivated. The smallest change the evidence justifies ships, nothing more.

1. Sync trunk first (`git fetch origin` and branch/worktree from current `origin/main`, or rebase the active branch onto `origin/main`), then create or link a tracking issue via `mf-mode issue create --title <title> --body <body>` or inspect an existing one with `mf-mode issue view <id>`. If `mf-mode` halts because no issue provider is configured, stop and ask the user to configure one; never run tracker CLIs directly.
2. Reproduce it yourself on the matching surface via the control skill (Non-negotiables), even when a debug or instrumentation protocol says to ask the user to reproduce. Ask the user only with a stated, specific reason the control surface cannot reach the target, and only after driving it as far as it goes. If it won't reproduce directly, synthesize the trigger, tighten conditions, or instrument until it fires.
3. Binary-search the cause. Form the candidate hypotheses, then rule them out until one survives. Seed them with a trace of the affected subsystem and the **mf-mode-why** skill for regression history. Each pass, take the split that cuts the most remaining problem space, get runtime evidence, eliminate. When program state is unclear, add instrumentation or logging and read it as the code runs. Don't guess. Drive a long or stubborn hunt with your harness's loop or wake-up mechanism. Confirm the surviving *mechanism* with runtime evidence before step 4's `mf-mode-architect` or an `mf-mode-interrogate` fan-out.
4. Plan the fix. If it crosses a function boundary, `mf-mode-architect` first. Delegate implementation to a subagent using the `bug-fix` role's model with a specific scope.
5. Verify on the same surface. The original repro now passes. "Inconclusive" or wrong-surface is not a pass. Flag it. Unit tests show branch behavior, not bug absence.
6. Stage the commits so the failing repro lands before the fix in git history. See the **mf-mode-tdd** skill for the failing-test-first cadence when the bug has a cheap local test path. Skip it when the test would be expensive, integration-heavy, or unclear.
   This is the canonical **sequence-verifiable-units** principle skill, the failing test first and the fix on top.
7. Run **Opening a PR**.

## Reply

what was broken, root cause, fix, how you verified. Paste failing-then-passing repro output verbatim.
