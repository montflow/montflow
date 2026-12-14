---
name: mf-setup
description: Set up Montflow, add domains, or repair an installation using the published mf setup command.
id: 30125a047df1d374
author: montflow
version: 2.2.0
license: MIT
dependencies:
  - executing-skills
groups:
  - workflow
---

# Set up or repair Montflow

Run these steps from the target Git repository. Use `npx --yes @montflow/cli`
or `bunx @montflow/cli` in place of `mf` if the CLI is unavailable.

1. Check whether Montflow 0.x is installed. It is if
   `.agents/@montflow/mode/workspace.json`, `.agents/@montflow/mode/roles.json`,
   or `.agents/@montflow/worktree.json` exists, or if `package.json` pins an
   `@montflow/cli` older than 1.0.0. If it is, do every step of
   [Upgrading to 1.0](https://github.com/montflow/montflow#upgrading-to-10)
   before the next step.
2. Run `mf setup --help` and `mf setup --list --json`. Read the current
   repository state, available domains, and dependencies.
3. Get the user's domain and configuration choices. Preserve existing settings
   unless the user requests a change. If standalone skills are synced and
   `.agents/@montflow/config.json` has no `skills` key, list the skill groups
   that exist and ask which groups to leave out. Pass the answer as
   `--skills-exclude group:<name>,group:<name>`.
4. Run `mf setup --plan --domains <a,b> --json` with the selected flags.
   Show the plan, including package and file changes and every warning,
   before applying it.
5. Replace `--plan` with `--apply` and pass the same choices. Read the
   apply and verify records. Report any failed step and its diagnostic.
6. Run `mf setup --check` to confirm that `AGENTS.md` has the current
   Montflow CLI rule. Every apply writes or updates that rule.
7. Show the user the changed files, including `AGENTS.md`,
   `.agents/@montflow/config.json`, and `.agents/@montflow/lock.json`. Rerun
   the same choices to repair an installation or select additional domains to
   extend it.

For the interactive wizard, run `mf setup` in a terminal.

# Reference

- [Installation](https://github.com/montflow/montflow#installation)
- [CLI output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md)
