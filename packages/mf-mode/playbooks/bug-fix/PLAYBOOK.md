---
name: bug-fix
kind: execution
description: "Reproduce a defect, root-cause it, and fix with runtime evidence."
skills:
  - mf-mode-architect
  - mf-mode-interrogate
  - mf-mode-why
principles:
  - sequence-verifiable-units
playbooks:
  - issue-intake
  - opening-a-pr
---

# Bug fix

**You own this task. Plan, review, verify.** Delegate investigation and the fix to subagents, stay in the lead. Pick each subagent's reasoning level for the job, per the Subagents section.

Be scientific. Every shipped line traces to runtime evidence. Belt-and-suspenders that "might help" is a hypothesis, not a fix. It does not ship. When evidence refutes a hypothesis, revert what it motivated. The smallest change the evidence justifies ships, nothing more.

1. Run **Issue intake** (`mf playbooks show issue-intake`, [output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md)) unless this session was already handed a linked issue.
2. Reproduce it yourself on the matching surface via the control skill (Non-negotiables), even when a debug or instrumentation protocol says to ask the user to reproduce. Ask the user only with a stated, specific reason the control surface cannot reach the target, and only after driving it as far as it goes. If it won't reproduce directly, synthesize the trigger, tighten conditions, or instrument until it fires.
3. Binary-search the cause. Form the candidate hypotheses, then rule them out until one survives. Seed them with a trace of the affected subsystem and the **mf-mode-why** skill for regression history. Each pass, take the split that cuts the most remaining problem space, get runtime evidence, eliminate. When program state is unclear, add instrumentation or logging and read it as the code runs. Don't guess. Drive a long or stubborn hunt with your harness's loop or wake-up mechanism. Confirm the surviving *mechanism* with runtime evidence before step 4's `mf-mode-architect` or an `mf-mode-interrogate` fan-out.
4. Plan the fix. If it crosses a function boundary, `mf-mode-architect` first. Delegate implementation to a subagent using the `bug-fix` role's model with a specific scope.
5. Verify on the same surface. The original repro now passes. "Inconclusive" or wrong-surface is not a pass. Flag it. Unit tests show branch behavior, not bug absence.
6. Stage the commits so the failing repro lands before the fix in git history. When the bug has a cheap local test path, run **Failing test first** below. Skip it when the test would be expensive, integration-heavy, or unclear.
   This is the canonical **sequence-verifiable-units** principle skill, the failing test first and the fix on top.
7. Run **Opening a PR**.

## Failing test first

Make the broken behavior executable before you change production code. The goal is a focused regression test that fails before the fix and passes after it. Run this section on its own for an explicit TDD, failing-test, or regression-test request.

1. **Understand the bug.** Identify the intended behavior, current behavior, affected path, and smallest observable reproduction.
2. **Choose the narrowest executable check.** Prefer the closest unit, component, integration, or regression test already used for that codepath. If no practical test path is obvious, do not create one from scratch just to satisfy the workflow.
3. **Write the failing test first.** Add the smallest focused test that would have caught the bug. The test encodes intended behavior, not the current implementation.
4. **Run the new test before fixing.** Confirm it fails for the intended reason. If it passes or fails for an unrelated reason, correct the test or reproduction before you edit the implementation.
5. **Fix the bug.** Make the smallest production change that satisfies the intended behavior while preserving nearby contracts.
6. **Rerun the regression test.** Confirm it now passes.

When a failing test is impractical (broad harness setup, brittle mocks, slow end-to-end infrastructure, production-only state, vague reproduction steps, or large unrelated fixture churn), use the closest executable regression check instead: a targeted script, manual reproduction command, browser automation, snapshot comparison, log assertion, or focused integration check. Prefer no new test over a bad test. A bad test mostly tests mocks, encodes implementation details, depends on timing or unrelated global state, needs expensive infrastructure for a small fix, or would be deleted right after proving the fix.

Guardrails:

- Do not change tests merely to match a wrong implementation.
- Do not weaken existing assertions unless the expected behavior has genuinely changed and the reason is clear.
- Keep the regression test focused on the bug. Avoid broad fixture churn or unrelated coverage expansion.
- If the bug is flaky, make the test deterministic where possible and document the signal being locked down.
- If the bug exposes a broader class of failures, first land the focused regression path, then consider sibling coverage.

## Reply

what was broken, root cause, fix, how you verified. Paste failing-then-passing repro output verbatim: name the failing-before test or check and the failure it produced, and the passing-after run. If failing-before evidence could not be shown, say why and name the closest regression check you used instead.
