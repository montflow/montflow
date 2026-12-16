---
'@montflow/cli': patch
'@montflow/mode': patch
'@montflow/playbooks': patch
'@montflow/traits': patch
---

Make `mf traits evaluate`, backed by an `effect/ai` `DecisionModel`, the only trait check, retire `mf-traits-apply`, replace `mf traits show` in playbook footers with `mf traits evaluate`, add `traits.evaluate` config and `doctor --check` readiness, and fix `mf mode workspace` bootstrap step resolution with `Array.isArray(step)`.
