---
"@montflow/mode": patch
---

`mf-mode workspace spawn` launches the agent harness by itself: the new `orchestrator` role's harness, model and effort, or the harness you run in when that role is unset, with the prompt as its first message. `--harness` names your harness when it cannot be detected. `--command` stays as a raw escape hatch. The dispatch-work and worktree-setup playbooks no longer pass `--command`.
