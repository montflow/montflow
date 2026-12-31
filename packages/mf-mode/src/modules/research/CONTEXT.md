# Research module

The research report contract and its pure checker. It holds the required `##`
headings (including What to spot-check), line caps per mode (light 120, deep
250), placeholder markers, at least one Mermaid diagram and Markdown table,
cited source IDs against `sources.tsv` or an inline source table, claim labels
and sources in `claims.tsv`, conflict statuses in `conflicts.tsv`, and local
Markdown links. Every finding is an error with a file path and line number. It
reads no files.

## Does not belong here

- Reading `scratchpad/<workspace>/` files, resolving link targets on disk, and
  turning findings into records — those live in
  `src/apps/cli/research-engines.apps.module.ts`, `records.apps.module.ts`, and
  `command.apps.module.ts`
- Writing the report or ledgers — the research playbooks own that
