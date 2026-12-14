---
name: opening-a-pr
kind: primitive
description: "Open a ready pr from small ordered commits with a conventional commits title and a body that passes mf mode pr check. invoked at the end of every other playbook."
skills:
  - mf-mode-deslop
---

# Opening a PR

Invoked at the end of every other playbook.

Work from a git worktree off trunk, and keep unrelated work out of it. Run `git fetch origin` and rebase onto current `origin/<trunk>` before pushing so the PR never opens out of date, with small, landable commits. Run the **mf-mode-deslop** skill over the diff before commit.

If the diff or review feedback reveals a recurring repository preference that still requires judgment, run `mf packages list --json --dir "$PWD"`. When the `traits` row has `installed: true`, check for related traits with `mf traits list --dir "$PWD"`. Use **mf-traits-review** to test the candidate against possible lint rules and other mechanical checks. Suggest adding or revising one trait for an uncovered criterion, with the proposed wording and evidence, in the reply or PR follow-ups. Get team acceptance before authoring it.

Commit rules:

- Stage files by explicit path with `git add -- <file>`, never `git add .` or `git add -A`.
- Derive the commit scope from the path: `packages/<name>/` or `apps/<name>/` gives `<name>`, another top-level directory gives its name, and a root file gets no scope.
- Never bypass a hook: no `--no-verify` or `-n` on `git commit`, no `--no-verify` on `git push`, no `LEFTHOOK=0`, and no overriding `core.hooksPath`. When a hook fails, fix the cause with the project's own tooling, re-stage, and commit again.
- Pick the files and the commit split yourself, and commit and push without asking.

Title: `type(scope): subject`, naming a real symbol when one carries the change. Body: a one-minute briefing a reviewer reads at a glance. Start from `mf mode pr template` ([output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md)): `## Summary`, `## What changed`, `## Decisions`, `## Proof`, `## Blast Radius`, `## Verification`, `## Follow-ups`, dropping the optional ones you have nothing for. Under `## Proof`, reference each screenshot, report PNG or video by its path relative to the body file, as in `![login](./login.png)`, and pass the same path to `--attach`. `gh` uploads each file to GitHub's attachment store and rewrites the reference to its `user-attachments` URL. Write the body to a file, run `mf mode pr check --title <title> --body-file <file>`, fix every `severity=error` record, and act on each `severity=hint` record that applies before you publish.

```bash
mf mode pr template > <scratch>/pr-body.md                    # then fill in each section
mf mode pr check --title "<title>" --body-file <scratch>/pr-body.md
gh pr create --base <trunk> --title "<title>" --body-file <scratch>/pr-body.md --attach <scratch>/shot.png
gh pr edit <number> --body-file <scratch>/pr-body.md --attach <scratch>/shot.png   # a PR that is already open
```

Attach images and videos only. GitHub's upload endpoint refuses PDFs and ZIPs, so keep the report PDF local and name its path in your reply. Proof lives only in the attachment store: never push it to an `assets/*` branch or commit it to the feature branch.

After publishing, check the proof. The body shows no `](./`, and every `user-attachments` URL in it answers 200 to an authenticated GET that follows the redirect (a HEAD gets 302 or 403). A failed upload leaves its relative path in the body and makes `gh` exit non-zero, so rerun `gh pr edit` with that file.

```bash
gh pr view <number> --json body --jq .body > <scratch>/published.md
grep -n '](\./' <scratch>/published.md                         # prints nothing
grep -o 'https://github.com/user-attachments/assets/[A-Za-z0-9-]*' <scratch>/published.md | while read -r url; do
  gh auth token | sed 's/^/Authorization: Bearer /' | curl -sL -o /dev/null -w "%{http_code} $url\n" --header @- "$url"
done                                                           # every line starts with 200
```

Stack follow-ups by base branch. Open PRs ready, through the run's PR tool with `draft: false`. Without one, use `gh pr create` without `--draft`, or `origin pr create --status open` when Origin's CLI resolves the repository. Opening a PR does not start a babysit.
