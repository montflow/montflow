---
"@montflow/mode": minor
---

PR proof lives only in GitHub's attachment store. `mf-mode pr attach` is removed, along with the orphan `assets/<branch>` branch it pushed PDFs and failed image uploads to. Attach images and videos with `gh pr create --attach` or `gh pr edit --attach`, and keep the report PDF local. The opening-a-pr playbook checks the published body for leftover `./` paths and for `user-attachments` URLs that do not answer 200. The worktree-cleanup playbook archives a leftover assets branch to `refs/archive/<branch>` before deleting it. `mf-mode report` now prints a `next=` hint for `gh pr edit --attach`.
