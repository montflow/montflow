---
name: mf-skills-sync
description: Copies this repo's public skills into a workspace's `.agents/skills/` store with the in-repo `mf skills sync` command. Resolves the source checkout (a local clone or a registered reference), syncs project-locally, verifies with `--check`, and reports each skill's outcome. Use when the user wants to install, sync, or update skills from this repo.
id: 2eb6346337a80569
author: Daniel Montilla
version: 4.1.0
license: MIT
metadata:
  internal: true
dependencies:
  - executing-skills
groups:
  - skills
  - workflow
---

# When To Use

Use when the user wants this repo's skills copied into a project's
`.agents/skills/` store, or refreshed from a newer checkout. This is a **sync**
flow:

1. Resolve the source checkout — a local clone, or a reference registered by
   `mf-references-add`
2. Sync the public skills into the target workspace with `mf skills sync`
3. Verify with `--check`, then report each skill's outcome

> **Prerequisite**: Load the [executing-skills](../executing-skills/SKILL.md)
> skill before running this pipeline. It governs how skills are loaded,
> executed, and verified.

Sync is project-local by design: it writes into `<target>/.agents/skills/`,
never a machine-wide skill directory. There is no npm package and no network
hop — the source is a checkout already on disk.

# Pipeline

## 1. Resolve the Source Checkout

Prefer a checkout already on disk:

- **This repository** — when the skill runs from a montflow clone, that clone is
  the source; no reference step needed.
- **A registered reference** — `.agents/@montflow/references/montflow/source`, registered by the
  `mf-references-add` pipeline and confirmed with
  `mf-references-find`.
- **No checkout at all** — run `mf-references-add` against
  `https://github.com/montflow/montflow` first. Do not clone by hand.

Record the path; pass it as `--source` whenever it is not the checkout the CLI
runs from:

```bash
S=.agents/@montflow/references/montflow/source
```

Install the checkout's dependencies once, and again after pulling:

```bash
(cd "$S" && bun install)
```

## 2. Present the Scope

Name the source and the target before writing anything:

- **Target** — `--target <workspace root>`, defaulting to the current
  directory. Ask when the user's intent is ambiguous.
- **Source** — `--source <checkout>`, defaulting to the montflow checkout the
  package runs from.
- **Public only** — a skill whose `SKILL.md` frontmatter carries
  `metadata.internal: true` is skipped, reported, and never copied.
  `mf-skills-sync` itself is internal, so it never lands in a target.
- **Selection** — the target's `.agents/@montflow/config.json` `skills` key
  picks which skills land: `include` (absent means all), then `exclude`, each
  a name, a glob, or `group:<name>` matching the `groups:` frontmatter.
  Skills named in `eject` belong to the repo and are never written. Skills a
  domain package ships come from that package's `doctor`, whatever `include`
  says.

## 3. Sync

```bash
# into the current workspace, from the checkout the CLI runs from
bun run --cwd "$S/apps/cli" cli skills sync --target "$PWD" --fields name,outcome,reason

# explicit source and target
bun run --cwd "$S/apps/cli" cli skills sync --source "$S" --target "$PWD" --fields name,outcome,reason
```

Sync is idempotent and leaves unrelated skills untouched. It records every
skill it wrote or found current in `.agents/@montflow/lock.json`. It prints one
record per source skill, `name=<skill> outcome=<outcome> reason=<reason>`:

```text
name=alpha outcome=added reason=""
name=beta outcome=updated reason=""
name=secret outcome=skipped reason=internal
```

`outcome` is `added`, `updated`, `unchanged`, or `skipped`; `reason` says why a
skill was skipped (`internal`, `cli-owned`, `ejected`, `excluded`,
`not-included`, or `diverged`) and is empty otherwise. A selector that matches
no skill prints a `warning:` line on stderr; report it to the user. `--verbose` adds `files` (`file:outcome` pairs), `source`, and
`target`; `--count` prints only the number of records.

Exit codes: `0` in sync or written, `1` drift (with `--check`), `2` usage
error. Output follows the [output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md).

## 4. Verify

```bash
bun run --cwd "$S/apps/cli" cli skills sync --source "$S" --target "$PWD" --check --fields name,outcome,reason
```

`--check` prints the same records, writes nothing, and exits `1` on drift. A
non-zero exit means the target is behind the source: stderr carries
`error: drift: <n> skills would change: <names>` and a `fix:` line with the
write command to re-run (step 3). A skill with `reason=diverged` was edited
locally and carries `metadata.diverged: true`; sync leaves it alone, so review
it by hand rather than expecting sync to overwrite it.

Sync writes `.agents/skills/.montflow-sync.json` recording the source path,
remote, commit, ref, version, and a version plus hash per skill. `mf version --dir <workspace>` reports it. The full update path, including
re-syncing a store, is [Update or repair](https://github.com/montflow/montflow#update-or-repair).

## 5. Report

Summarize per skill: `name`, `version` (from its `SKILL.md` frontmatter), and
outcome. Call out skipped internal skills once, not per skill.

If the target is a git repo, ask whether to commit the `.agents/skills/` changes.

# Reference

- **Source repo**: `https://github.com/montflow/montflow`
- **Installation**: [Montflow README](https://github.com/montflow/montflow#installation)
- **References**: `mf-references-add`,
  `mf-references-find`
- **Skill authoring**: [authoring-skills](../authoring-skills/SKILL.md)
- **Skill execution**: [executing-skills](../executing-skills/SKILL.md)
- **Output contract**: [output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md).
