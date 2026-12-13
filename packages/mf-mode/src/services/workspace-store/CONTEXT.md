# Workspace store service

Reads the workspace and issue provider config: the global default at
`~/.config/montflow/workspace.json` (or `$XDG_CONFIG_HOME/montflow/workspace.json`,
or `$MF_MODE_WORKSPACE_CONFIG`), the committed repo config (the `mode.workspace`
key of `<root>/.agents/@montflow/config.json`, read through `@montflow/cli`),
and arbitrary extended config files referenced via `extends`.
