---
name: visual-parity
description: "Pixel-exact ui equivalence between two implementations."
principles:
  - separate-before-serializing-shared-state
playbooks:
  - opening-a-pr
---

# Visual parity

**You own pixel-exact equivalence. The baseline is the spec. You do not touch it.** Equivalence is verified by image diff, not by eye.

1. Sync trunk first (`git fetch origin` and branch/worktree from current `origin/main`, or rebase the active branch onto `origin/main`), then create or link a tracking issue via `mf-mode issue create --title <title> --body <body>` or inspect an existing one with `mf-mode issue view <id>`. If `mf-mode` halts because no issue provider is configured, stop and ask the user to configure one; never run tracker CLIs directly.
2. Establish the baseline first, before any migration: a visual regression harness that screenshots the current component across its states, plus the target when matching two implementations. No baseline, no parity claim. A blocking prerequisite, not a follow-up.
3. Anti-shortcut clauses, stated and held: no harness modifications, no baseline tampering, no component restructuring to make a diff pass. If the baseline looks wrong, stop and ask, don't edit it.
4. Migrate one component at a time. Parallelize across worktrees, one owner per component (the **separate-before-serializing-shared-state** principle skill). Shared primitives migrate first as a blocking phase.
5. Verify each component against its baseline via image diff on the matching surface via the control skill. A nonzero diff is a fail. Investigate the pixel delta. a loop per component until the diff is zero.
6. Run **Opening a PR** per component or per safe batch.

## Reply

components migrated, the diff result for each, the baseline harness location, what's left.
