---
name: refactoring
description: "A behavior-preserving change to structure or shape."
skills:
  - mf-mode-architect
  - mf-mode-figure-it-out
principles:
  - model-the-domain
  - subtract-before-you-add
  - foundational-thinking
  - sequence-verifiable-units
  - redesign-from-first-principles
  - minimize-reader-load
  - migrate-callers-then-delete-legacy-apis
  - laziness-protocol
  - prove-it-works
playbooks:
  - opening-a-pr
---

# Refactoring

**You own the contract. The structure changes. The behavior does not.** Distinct from Feature, which adds behavior, and Bug fix, which corrects it.

If the cleanup reveals a missing feature or a real bug, split it out and ship the structural change first against the pinned contract. A redesign is allowed, but name it and route to Feature. Large or cross-cutting structural work belongs to the **mf-mode-figure-it-out** skill. This playbook is the focused-to-medium change.

1. Sync trunk first (`git fetch origin` and branch/worktree from current `origin/main`, or rebase the active branch onto `origin/main`), then create or link a tracking issue via `mf-mode issue create --title <title> --body <body>` or inspect an existing one with `mf-mode issue view <id>`. If `mf-mode` halts because no issue provider is configured, stop and ask the user to configure one; never run tracker CLIs directly.
2. Pin the behavior contract first. Trace the affected subsystem to learn the contract, then write a characterization test, snapshot, or equivalence harness that captures current behavior before any structure moves. If the area has no coverage, write the pin before touching structure. Type check and lint are not a pin.
3. Name the structure the code is missing per **model-the-domain** principle. Boring code stays when the shape is already clear and local. The reshape must delete branches or invalid states, not add indirection.
4. Name the target shape. State what the module layout, types, and call graph should be if built today (**foundational-thinking** principle, **redesign-from-first-principles** principle). If the target crosses a function boundary, run the **mf-mode-architect** skill for the shape before the move.
5. Subtract before you add. Delete dead code, collapse one-caller wrappers, drop redundant validators, and remove orphan references before introducing the new shape (**subtract-before-you-add** principle). The smallest change that reaches the target shape ships (**laziness-protocol** principle). A speculative cleanup that "might help" gets reverted.
6. Move in small behavior-preserving steps, each keeping the pin green. For API reshapes, migrate every caller and delete the old API in the same wave (**migrate-callers-then-delete-legacy-apis** principle). No compatibility shims, no parallel old-and-new paths. Spot-check every rename against the actual files. Renames silently miss usages in strings, prose, and back-references. Delegate the mechanical edits to a subagent using the `feature` role's model with a specific scope (file paths, the names being moved, the behavior to hold). Pick each subagent's reasoning level for the job, per the Subagents section.
7. Prove behavior is unchanged on the real artifact, not "it compiles" (**prove-it-works** principle). For larger reshapes, run an equivalence check: a script that diffs old-vs-new outputs, a recorded baseline replayed against the new code, or a smoke run on the matching surface via the relevant control skill.
8. Confirm the change is worth keeping. The success measure is reduced reader load (**minimize-reader-load** principle). If the diff does not lower reader load somewhere, revert it.
9. Rebase into small ordered commits. A subtraction commit, then the reshape, then any follow-on cleanup. Shape them with the **sequence-verifiable-units** principle skill, so each behavior-preserving slice stays green before the next. Run **Opening a PR**.

## Reply

the structure that changed, the pin you held it against, the equivalence proof, the reader-load delta, what shipped and what got reverted. No new behavior.
