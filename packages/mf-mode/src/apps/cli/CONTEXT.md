# CLI app

The `mf mode` command handles roles, dispatch, reports, PR checks, workspaces,
and issues. `mf mode doctor` installs the shipped artifacts. `mf mode verify`
checks roles and workspace configuration.

## Belongs here

- `engines.apps.module.ts` — every decision: the current harness, the loaded
  and verified file, the resolution, the dispatch plan. Structured in, data
  out, failures as a displayable string naming the fix
- `records.apps.module.ts` — each command's output schema (`defineOutput`) and
  pure `data -> rows` builders; `respond` from `@montflow/cli` prints them as
  `key=value` records, each resolved seat ending in `next=`
- `command.apps.module.ts` — the mode command tree loaded by `apps/cli`

## Rules

- The CLI test exercises each command path and checks the commands shown in
  shipped instructions.
- **Never guess the harness.** No `--harness`, no `MF_MODE_HARNESS`, and not
  exactly one harness's markers is a refusal.
- **Nothing resolves from a file with errors.** `resolve`, `show`, `set` and
  `dispatch` refuse and point at `roles verify`.
- **`dispatch` never runs a native or dropped seat.** It refuses and says what
  to do instead.
- **A failure is `checkFailed` (exit 1) or `usage` (exit 2)** from
  `@montflow/cli`, printed to stderr with a `fix:` line; `dispatch` passes the
  worker's exit code through `process.exitCode`, never `process.exit`.
- **Agents read playbooks and principles through the CLI.** The binary test
  fails when shipped skill, playbook, principle, or profile text points at a
  store file (`@montflow/playbooks/`, `.../PLAYBOOK.md`) instead of
  `mf playbooks show <name>`, since only the CLI applies extensions.
