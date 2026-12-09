# CLI app

Two front ends over one set of engines: the `mf profiles` command (Bun +
`effect/cli`) and the slash command `/mf-profiles-cli`. Both
expose the same paths — list, show, verify, create, modify, delete — in the
same shape as [interactive](../interactive/CONTEXT.md). Neither opens a dialog
or spawns an agent: missing input fails with a message, so agents and scripts
can drive them mechanically (e.g. from a script or a tool call).

## Belongs here

- `engines.apps.module.ts` — the operations (`list`, `show`, `create`,
  `modify`, `remove`, `verifyAll`, `filterByStatus`) plus `resolveListStatus`
  for `list --status valid|invalid`. Structured in, data out: no argv, no
  output. `verifyAll` also checks each profile's declared skills through
  [`SkillCheck`](../../modules/skill-check/CONTEXT.md)
- `command.apps.module.ts` — the domain command tree loaded by `apps/cli`.
  Each command declares its fields with `defineOutput` and prints through
  `respond`, so output follows the [output contract](../../../../../apps/cli/CONTRACT.md):
  `key=value` records by default; `show` prints the profile document raw
- `cli.apps.module.ts` — the `/mf-profiles-cli` parser, `run`, and `register`;
  a hand-rolled parser because the slash command passes one argument string, not an argv array

## Rules

- **Engines know nothing about argv or output.** Their failure is a displayable
  string. That is what lets the binary and the slash command share behaviour
  rather than duplicate it.
- **`--dir` is the workspace root**, not the profiles directory: the store is
  always `<root>/.agents/@montflow/profiles`, and the skills check reads
  `<root>/.agents/skills`. Default is the working directory.
- **A failure is `checkFailed(message, fix)` (exit 1) or `usage(message, fix)`
  (exit 2).** The contract writes `error: <message>` and `fix: <command>` to
  stderr, so stdout stays parseable.

## Does not belong here

- Dialog flows — those live in [interactive](../interactive/CONTEXT.md)
- Agentic workflows — those live in the interactive flows via the
  extension's generator/modifier ports
- Profile shapes, codecs, and file Effects — those live in
  `../../modules/profiles/`
- Persistence — the `ProfileStore` service (`../../services/`), provided
  as `live` at invocation; Node layer provisioning stays in the
  extension entry
