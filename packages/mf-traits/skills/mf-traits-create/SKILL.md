---
name: mf-traits-create
description: 'Use when the team accepts a new repository preference. Write a single criterion with mf traits create and verify the saved trait.'
id: f78063e7feb1cf2c
author: montflow
version: 1.0.0
license: MIT
---

# Create a trait

A trait is one concrete repository preference that takes judgment to apply. If a lint rule or another mechanical check can reliably decide the whole criterion, use the check. Use [mf-traits-review](../mf-traits-review/SKILL.md) to evaluate the draft before saving it.

1. Run `mf traits list --dir "$PWD"` at the repository root. Read related traits with `mf traits show <name> --dir "$PWD"`. Compare their scope and requirements. If one already covers the preference, reuse it or use `mf-traits-modify`.
2. Choose a unique lowercase kebab-case name of at most 80 characters. Omit the `trait-` prefix. Identify the subject and write one standalone requirement that a reviewer can evaluate. Split independent criteria into separate traits.
3. Explain why the criterion matters in `purpose`. Put scope limits and exceptions in `applicability`. Use optional `--author` to credit a person or team and `--source` to identify the origin, such as a repository path, link, or commit. Reserve the Markdown body for examples and supporting evidence. Keep every obligation in the requirement.
4. Adapt this example to the accepted proposal. Omit optional flags that do not apply.

```sh
mf traits create retry-attempts --dir "$PWD" \
	--subject 'Effect tests of service retries' \
	--requirement 'Observe retry attempts through calls to the service dependency.' \
	--purpose 'Tests survive changes to the retry schedule implementation.' \
	--applicability 'Exclude tests of the schedule itself.' \
	--body 'For example, record each call in a fake service.'
```

5. Run `mf traits verify <name> --dir "$PWD"` and `mf traits show <name> --dir "$PWD"`. Compare the saved criterion with the proposal. Report the repository file `.agents/traits/<name>.md` and the verification result.

See the [CLI output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md).
