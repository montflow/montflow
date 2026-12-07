# CLI app

The `mf mode` command handles roles, dispatch, reports, PR checks, workspaces,
and issues. `mf mode doctor` installs the shipped artifacts. `mf mode verify`
checks roles and workspace configuration.

## Belongs here

- `engines.apps.module.ts` — every decision: the current harness, the loaded
  and verified file, the resolution, the dispatch plan. Structured in, data
  out, failures as a displayable string naming the fix
- `renderers.apps.module.ts` — pure `data -> text`; agent-first `key=value`
  lines, each seat ending in `next=`; `--human` tables; `--verbose` additive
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
- **A non-zero exit is set inside the handler**, never `process.exit`.
- **Agents read playbooks and principles through the CLI.** The binary test
  fails when shipped skill, playbook, principle, or profile text points at a
  store file (`@montflow/playbooks/`, `.../PLAYBOOK.md`) instead of
  `mf playbooks show <name>`, since only the CLI applies extensions.
