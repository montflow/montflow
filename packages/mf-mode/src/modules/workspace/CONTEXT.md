# Workspace module

Pure domain model for backend-agnostic workspace and issue-tracker providers.
No IO.

## Belongs here

- The personal file schema (`WorkspaceConfigFile`: `version` plus the
  `RepoWorkspace` fields from `@montflow/cli`), its strict `decode` / `encode`,
  and `presetIssues`, which also checks the repo's `mode.workspace`
- Built-in preset registry (`herdr-app`, `herdr-tui`, `github`, `linear`)
- `extends` target classification (built-in preset vs config file path)
- Config merging (base + override, global + repo)
- Explicit fail-loudly halt messages when unconfigured or a domain is missing
- Pure command plan builders and output parsers for built-in presets and custom
  provider scripts (`MF_MODE_*` env contract)

## Does not belong here

- Reading or writing config files — `../../services/workspace-store/`
- Running commands or probing `PATH` / executable bits — `../../services/host/`
- Recursive `extends` file loading and CLI orchestration — `../../apps/cli/`
