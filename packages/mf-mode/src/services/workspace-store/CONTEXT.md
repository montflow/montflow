# Workspace store service

Reads and writes `workspace.json` files: the global default at
`~/.config/montflow/workspace.json` (or `$XDG_CONFIG_HOME/montflow/workspace.json`,
or `$MF_MODE_WORKSPACE_CONFIG`), the git-ignored repo override at
`<root>/.agents/@montflow/mode/workspace.json`, and arbitrary extended config
files referenced via `extends`.
