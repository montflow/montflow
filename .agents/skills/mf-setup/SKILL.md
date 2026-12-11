---
name: mf-setup
description: Set up Montflow, add domains, or repair an installation using the published mf setup command.
id: 30125a047df1d374
author: montflow
version: 2.0.0
license: MIT
dependencies:
  - executing-skills
groups:
  - workflow
---

# Set up or repair Montflow

Run these steps from the target Git repository. Use `npx --yes @montflow/cli`
or `bunx @montflow/cli` in place of `mf` if the CLI is unavailable.

1. Run `mf setup --help` and `mf setup --list --json`. Read the current
   repository state, available domains, and dependencies.
2. Get the user's domain and configuration choices. Preserve existing settings
   unless the user requests a change.
3. Run `mf setup --plan --domains <a,b> --json` with the selected flags.
   Show the plan, including package and file changes, before applying it.
4. Replace `--plan` with `--apply` and pass the same choices. Read the
   apply and verify records. Report any failed step and its diagnostic.
5. Show the user the changed files. Rerun the same choices to repair an
   installation or select additional domains to extend it.

For the interactive wizard, run `mf setup` in a terminal.

# Reference

- [Installation](https://github.com/montflow/montflow#installation)
- [CLI output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md)
