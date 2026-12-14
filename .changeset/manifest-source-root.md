---
'@montflow/cli': patch
---

`loadManifest` now rejects an `artifacts.json` entry whose `source` is not the kind's package directory plus the artifact name: `skills/<name>`, `profiles/<name>`, `principles/<name>`, `playbooks/<name>`, `prompts/<name>.json`, or `traits/<name>.md`. The new `SOURCE_ROOT` table and `expectedSource` export hold the rule.
