---
'@montflow/profiles': patch
---

The npm package no longer contains `profiles/TEMPLATE.md`. No code read it, `artifacts.json` did not declare it, and `doctor` never installed it. The profile store still seeds `.agents/@montflow/profiles/TEMPLATE.md` from its built-in template.
