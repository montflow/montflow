---
name: mf-traits-apply
description: Applies a named repository trait to specified files, directories, packages, or the entire codebase. Use when asked to bring existing code into alignment with a trait.
id: 5dcb0e52c8bb0f57
author: montflow
version: 1.0.0
license: MIT
groups:
  - refactoring
---

# When To Use

Use when asked to apply a saved trait to existing code. A trait gives one repository-specific criterion that takes judgment to apply.

# Pipeline

1. Resolve the trait name and target from the request. Read `mf traits show <name> --dir "$PWD"` and verify it with `mf traits verify <name> --dir "$PWD"`. Use the requested files, directories, packages, or diff. Scan the full repository when the user requests it. If the target is unclear, confirm the scope before editing.
2. Read instructions for the target and identify where the trait's subject and applicability match. Inspect representative compliant examples and potential violations in context. Use search to find candidates, then evaluate each against the requirement, purpose, and exceptions. If applicability is unclear or a local instruction conflicts, flag that case for review.
3. Fix confirmed violations with the smallest edits that satisfy the trait. Preserve unrelated work and existing behavior unless the requested change requires otherwise. Keep edits within the target. Flag any required changes outside it.
4. Recheck the affected code against the trait, inspect the diff, and run the repository's relevant scoped checks. Report what changed, where the criterion was already satisfied, any unresolved cases, and the verification result.
