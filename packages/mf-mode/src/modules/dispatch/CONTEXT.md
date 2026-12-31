# Dispatch module

The headless command for one seat on one harness, and the interactive one
`workspace spawn` launches. Pure: builds argv, never spawns (`../../services/host/` does).

## Belongs here

- `plan` — `claude -p`, `codex exec`, `opencode run`, `pi -p`, `agy -p`, with the model,
  effort, and write or read-only access each harness spells its own way
- `launch` — the interactive command `workspace spawn` runs for a `Target`
  (harness, plus a role's model and effort): `env MF_MODE_HARNESS=<h> <binary>`
  with each harness's flags and the prompt; a role-selected OpenCode runs
  `opencode mini --model model#variant` because the full TUI's `--prompt` ignores role model
- `describe` — the plan as one line with the brief replaced by `<brief>`
- `body` and `prompt` — a profile's instructions, then the brief
