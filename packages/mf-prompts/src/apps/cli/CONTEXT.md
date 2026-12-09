# CLI app

Two front ends over one set of engines: the `mf prompts` command (Bun +
`effect/cli`) and the OpenCode slash command of the same name. A hand-rolled
parser for the slash form, a `Command` tree for the binary, and nothing shared
below the parser.

## Belongs here

- `engines.apps.module.ts` — the operations (`list`, `load`, `verify`,
  `inspect`, `render`, `plan`, `doctor`, `create`, `modify`, `remove`) plus the
  shared input grammars: `keyValues` for `key=value` positionals,
  `parseVariableSpec` for `name[:o|d=…]`, and `resolveListStatus` for
  `list --status valid|invalid`
- `command.apps.module.ts` — the domain command tree loaded by `apps/cli`.
  Each command declares its fields with `defineOutput` and prints through
  `respond`, so output follows the [output contract](../../../../../apps/cli/CONTRACT.md):
  `key=value` records by default, `--verbose` only adds
- `slash.apps.module.ts` — the `/mf-prompts` parser, `run`, and `register`,
  with its own plain-text notification formatters

The interactive menu is a different command: `/mf-prompts`,
`../interactive/`.

## Rules

- **Engines know nothing about argv or output.** They take structured
  arguments, return data, and fail with a displayable string. That is what lets
  the binary and the slash command share behaviour rather than duplicate it —
  the duplication this module replaced.
- **The skills gate lives in `engines.plan`, not a front end.** "You may not
  start a run on stale guidance" is a domain rule; putting it in the engine is
  what stops one surface growing a private way around it. The gate is
  read-only, so resolving a plan never mutates the repository.
- **`invocation` is threaded into every refusal.** The two front ends spell the
  same action differently (`mf prompts execute` vs `/mf-prompts execute`),
  and fix-it advice naming a form the reader cannot type is worse than none.
- **The binary does not execute.** It has no `ModelRuntime`; `prompt_execute`
  and the slash command own that. So `mf prompts execute` validates, renders,
  and prints what _would_ be sent. Its own description says so.
- **A failure is `checkFailed(message, fix)` (exit 1) or `usage(message, fix)`
  (exit 2).** The contract writes `error: <message>` and `fix: <command>` to
  stderr, so stdout stays parseable.

## Does not belong here

- Prompt shapes, codecs, rendering, and verification — `../../modules/prompts/`
- The variable table and the execute planner — `../../modules/prompt-execute/`,
  which both front ends call so they cannot disagree
- Dialog flows — [interactive](../interactive/CONTEXT.md)
- Running an agent — the `PromptExecutor` port, injected by the extension
- Persistence — the `PromptStore` service, provided as `live` at invocation

## Running

Run the unified CLI from the repository root.

```bash
bun run mf prompts list
bun run mf prompts verify commit
```
