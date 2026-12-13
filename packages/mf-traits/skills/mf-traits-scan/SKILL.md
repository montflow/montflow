---
name: mf-traits-scan
description: 'Use for a read-only scan of recurring repository preferences. Return evidence and proposed trait wording for the team to review.'
id: f289bc5af622a029
author: montflow
version: 1.0.0
license: MIT
---

# Scan for repository preferences

A trait is one recurring, repository-specific review criterion that requires judgment about intent, context, or tradeoffs. A criterion a lint rule or another mechanical check could fully enforce belongs in that check.

Keep the scan read-only. Return proposals in the reply. Never write files, install packages, run repairs, or execute project scripts during the scan.

1. Read repository and package instructions, contributor guides, and review checklists. Record which directories each instruction covers.
2. Inspect representative source files and tests. Look for repeated choices and counterexamples. Where history is available, use `git log -p -- <path>` to find corrections and their reasons. State any gaps in the evidence.
3. Read relevant type definitions, lint rules, tests, and CI configuration. Use [mf-traits-review](../mf-traits-review/SKILL.md) on each draft to assess whether a current or feasible check can fully enforce it. For partial coverage, isolate the decision that still needs judgment.
4. Run `mf traits list --dir "$PWD"` at the repository root. Compare each candidate with related entries via `mf traits show <name> --dir "$PWD"`. Drop duplicates. Flag conflicts and possible revisions.
5. Return a shortlist in order of evidence strength. If no recurring preference remains, say so. Do not turn a single example into a team rule.

For each proposal, include the following details.

- Cite file paths and line numbers for repeated examples. Include relevant commit IDs when available.
- Propose a name, a subject, one standalone requirement, and its purpose.
- State the scope and exceptions in `applicability`. Note any counterexamples.
- Explain overlap with existing traits and mechanical checks. Name the judgment left to a reviewer.

End the scan here. For a proposal the team accepts, hand the wording and evidence to `mf-traits-create` or `mf-traits-modify` in a separate authoring step.

See the [CLI output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md).
