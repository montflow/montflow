---
'@montflow/cli': patch
'@montflow/mode': patch
'@montflow/profiles': patch
'@montflow/prompts': patch
'@montflow/references': patch
'@montflow/skills': patch
'@montflow/traits': patch
---

Each `artifacts.json` moves to schema 2 and holds a `retired` list: one entry with `kind`, `name`, `since`, and `hash` for each artifact that a past release shipped and a later release dropped. `loadManifest` rejects schema 1 and a malformed or duplicate `retired` entry. `mf-release:check` fails when an artifact leaves `artifacts` without a `retired` entry, and prints the entry to add. `doctor` does not act on `retired` yet.
