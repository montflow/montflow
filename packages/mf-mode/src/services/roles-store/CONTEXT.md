# Roles store service

Reads and writes the roles: the `mode.roles` key of the committed
`.agents/@montflow/config.json`, through `readConfig` and `updateConfig` from
`@montflow/cli`. Also reads the installed profile a dispatched worker runs as,
and the brief file.
