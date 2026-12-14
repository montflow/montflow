---
name: mf-traits-modify
description: 'Use when the team changes a repository preference, its scope, or its examples. Update the existing trait with mf traits modify and verify the result.'
id: 39bc1b479c1dcb00
author: montflow
version: 1.1.0
license: MIT
---

# Modify a trait

A trait records one repository preference that requires judgment about the code in context. Criteria that a lint rule or another mechanical check can fully enforce belong in that check. Use [mf-traits-review](../mf-traits-review/SKILL.md) to evaluate changes to the criterion before saving them.

1. Run `mf traits list --dir "$PWD"` at the repository root. Read the target and related traits with `mf traits show <name> --dir "$PWD"`. Compare requirements, scope, and exceptions. Identify any conflict before editing.
2. Keep one standalone criterion in `requirement`. Use `subject` for what reviewers assess, `applicability` for scope and exceptions, and `purpose` for the reason. Route an independent criterion to `mf-traits-create` after checking for overlap.
3. Pass only the fields that changed, including `--author` or `--source` when updating attribution. Preserve unrelated examples and references when replacing the Markdown body with `--body`. Keep the name stable so playbooks can still resolve it.

```sh
mf traits modify retry-attempts --dir "$PWD" \
	--applicability 'Exclude schedule tests and tests of client transport retries.'
```

4. Run `mf traits verify <name> --dir "$PWD"` and `mf traits show <name> --dir "$PWD"`. Check that the requested case now fits and that the exceptions still hold. Report the saved file and verification result. Changes to a packed trait go to `.agents/@montflow/traits/extensions/<name>.md`. Repository traits in `.agents/traits/` keep their current path.

See the [CLI output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md).
