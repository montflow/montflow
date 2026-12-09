---
name: mf-skills-create
description: Authors a workspace skill under .agents/skills/<name>/ — a SKILL.md with the required frontmatter and `# When To Use` / `# Pipeline` / `# Reference` body — from the rules below. Use when an agent must create a skill directly, without dispatching a session or shelling out.
id: 94b1651acdb76a86
author: montflow
version: 1.2.2
license: MIT
groups:
  - skills
dependencies:
  - executing-skills
---

# When To Use

Use when a new **workspace skill** must be authored under
`.agents/skills/<name>/`. The agent writes `SKILL.md` itself from the rules
below — it does not dispatch a session and does not call a CLI to create the file.

> **Prerequisite**: Load the [executing-skills](../executing-skills/SKILL.md)
> skill before running this pipeline. It governs how skills are loaded,
> executed, and verified.

# Pipeline

## 1. Choose the Name

`<name>` is a kebab-case slug (lowercase alphanumeric groups joined by single
hyphens) and becomes both the directory name and the frontmatter `name`. Create
exactly one skill, then stop. If a skill with that name already exists, pick a
fresh name.

**Extension-owned skills are namespaced.** A skill that ships as the payload of a
`@montflow/*` plugin MUST be named `mf-<name>` — prefixed `mf-` — so
the repo can tell a skill it owns (and holds to the full standard) from a
generic or vendored one. Workspace-only skills may use any
kebab name.

## 2. Write the Frontmatter

`SKILL.md` opens with a `---` block. These fields are required:

| Field         | Rules                                                                   |
| ------------- | ----------------------------------------------------------------------- |
| `name`        | kebab-case; must equal the directory name                               |
| `description` | one or two sentences saying WHEN to use the skill (it drives selection) |
| `id`          | exactly 16 lowercase hex chars, immutable once set                      |
| `author`      | who maintains the skill                                                 |
| `version`     | SemVer, starting at `1.0.0`                                             |

Optional: `license` (defaults to MIT), `groups` (list), `dependencies` (list of
skill names to load first).

**Diverging from the standard.** A montflow skill that intentionally does not
follow the full standard carries `metadata.diverged: true`. The verifier then
exempts it: `mf skills verify` prints no finding for it and exits 0 instead of
checking the standard, and the interactive menu hides `Transform to standard`.
On the target side, `mf skills sync` leaves a diverged skill alone (reported
`outcome=skipped reason=diverged`), so the skill stops receiving upstream updates until the
flag is removed. Use this only when a skill must keep a non-standard shape on
purpose. Generic and vendored skills never need it — they are not held to the
standard anyway.

```yaml
metadata:
  diverged: true
```

Generate the `id` once, then never change it:

```
uuidgen | tr -d '-' | cut -c1-16 | tr 'A-Z' 'a-z'
```

## 3. Write the Body

The body has exactly these three top-level sections:

- `# When To Use` — the trigger conditions; when the agent should apply this skill.
- `# Pipeline` — the numbered steps. Use `##` for steps and `###` for sub-steps.
  Give concrete inputs, outputs, and edge cases.
- `# Reference` — links to files in the skill directory and the contract source.

Keep it compressed: the body loads into agent context on every use, so no filler.

## 4. Optional Supporting Files

Add only what the skill needs: `CHANGELOG.md` (dated entries), `references/`,
`templates/`, or `scripts/`. Reference each one from `# Reference`.

## 5. Self-Check Before You Stop

- The directory name equals frontmatter `name`.
- `id` is 16 lowercase hex chars; `version` is SemVer; `author` and `description` are non-empty.
- The body has `# When To Use`, `# Pipeline`, and `# Reference`.
- A diverged skill prints no finding; every other montflow skill verifies clean.
- Verify mechanically, then fix every issue it reports:

```bash
mf skills verify <name> --fields field,message     # the binary, scriptable
/mf-skills verify <name> --fields field,message    # the same command in the OpenCode host
```

A finding prints one record per problem, then an `error:` line and a `fix:`
line on stderr. For a skill with no `id`, the output is:

```text
field=id message="Required frontmatter field is missing or empty."
```

Exit codes: `0` clean (prints nothing), `1` at least one finding, `2` usage
error. Output follows the [output contract](https://github.com/montflow/montflow/blob/main/packages/mf-cli/CONTRACT.md).

- Nothing outside `.agents/skills/` was touched.

# Reference

- **Skill format**: `.agents/skills/<name>/SKILL.md` — one directory per skill.
- **Contract source**: `packages/mf-skills/src/modules/skill/skill.module.ts` (`verifySkillFile`).
- **Executor skill**: [executing-skills](../executing-skills/SKILL.md).
- **Output contract**: [output contract](https://github.com/montflow/montflow/blob/main/packages/mf-cli/CONTRACT.md).
