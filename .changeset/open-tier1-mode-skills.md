---
"@montflow/mode": patch
---

The model can now invoke `mf-mode-typescript-best-practices`, `mf-mode-no-comments`, `mf-mode-deslop`, and `mf-mode-technical-writing` on its own. They no longer set `disable-model-invocation`, so Claude Code stops rejecting a model-initiated call with "cannot be used with Skill tool due to disable-model-invocation". Workflow skills such as `mf-mode`, `mf-mode-swarm`, and `mf-mode-arena` stay gated.
