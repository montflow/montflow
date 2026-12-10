---
"@montflow/mode": minor
---

Skills and playbooks now point at each other correctly.

- New `figure-it-out` playbook holds the `/mf-mode-figure-it-out` procedure, and `refactoring` lists it under `playbooks:`.
- The restored `session-pickup` playbook holds the `/mf-mode-recall` procedure and its capsule, threads, problems, next move contract.
- `bug-fix` gains a **Failing test first** section with the `/mf-mode-tdd` procedure.
- The three skills stay as short entries that run the playbook, so the slash commands start the same procedures.
- `opening-a-pr` gains commit rules: stage by explicit path, derive the scope from the path, and never bypass a hook.
- Frontmatter now lists what the bodies already name: `mf-mode-deslop` on `opening-a-pr` and `autopilot-full`, `mf-skills-create` and `mf-skills-modify` on `authoring-a-skill`, `opening-a-pr` on `autopilot-stack`, and `prototype` on `multi-phase-plan`.
