---
'@montflow/cli': patch
'@montflow/mode': patch
'@montflow/profiles': patch
'@montflow/prompts': patch
'@montflow/references': patch
'@montflow/skills': patch
'@montflow/traits': patch
---

Each package now lists the artifacts it ships in `artifacts.json` under an `artifacts` key. The old name was `payload.json` with a `payloads` key. The published packages contain `artifacts.json` in place of `payload.json`. `doctor` installs the same artifacts as before.
