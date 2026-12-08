---
name: mf-skills-modify
description: Modifies, updates, extends, or audits an existing workspace skill under .agents/skills/<name>/ while keeping the skill schema valid. Use when an agent must edit a skill, add to it, or fix its shape without dispatching a session.
id: c0eec01fb3fdeac6
author: montflow
version: 1.1.2
license: MIT
groups:
  - skills
dependencies:
  - executing-skills
---

# When To Use

Use when an existing **workspace skill** under `.agents/skills/<name>/` must be
modified, extended, audited, or brought back into the standard shape. The agent
edits the files itself — it does not dispatch a session.

> **Prerequisite**: Load the [executing-skills](../executing-skills/SKILL.md)
> skill before running this pipeline. It governs how skills are loaded,
> executed, and verified.

# Pipeline

## 1. Identify the Target

Confirm which skill to change; if unspecified, ask. Locate it at
`.agents/skills/<name>/` and list its files.

## 2. Load the Current State

Read `SKILL.md` and every supporting file. Note the frontmatter (`name`, `id`,
`author`, `version`, `license`, `groups`, `dependencies`) and the body's three
sections. Also note `metadata.diverged: true`: a skill carrying it is exempt
from the standard, so `mf skills verify` prints no finding for it rather than
checking the shape.

## 3. Plan and Confirm the Change

Outline what changes, whether `version` should increment (patch for fixes, minor
for additions, major for restructuring), and whether `CHANGELOG.md` needs an
entry. Present the plan before editing.

## 4. Edit

- Keep the schema valid: `name` still equals the directory; `id` never changes;
  `# When To Use`, `# Pipeline`, and `# Reference` stay present.
- Preserve frontmatter fields you are not intentionally changing, including
  `metadata.diverged: true` when the skill carries it.
- Add `metadata.diverged: true` only when the skill must intentionally keep a
  non-standard shape; the verifier will stop holding it to the standard, and
  `mf skills sync` will stop overwriting the skill (reported
  `outcome=skipped reason=diverged`)
  so it stops receiving upstream updates.
- Keep the description saying WHEN to use the skill.
- Reference existing skills only; do not invent dependency names.
- Update `CHANGELOG.md` when the change is user-visible.

## 5. Self-Check Before You Stop

- `name`, `id`, `author`, `version`, and `description` are still valid (unless
  the skill is diverged, which is a conscious opt-out).
- The three body sections are present.
- Verify mechanically, then fix every issue it reports:

```bash
mf skills verify <name> --fields field,message     # the binary, scriptable
/mf-skills verify <name> --fields field,message    # the same command in the OpenCode host
```

A clean skill prints nothing and exits `0`. A finding exits `1` and prints the
record and the `fix:` line described in `mf-skills-create`. Output follows the
[output contract](https://github.com/montflow/montflow/blob/main/packages/mf-cli/CONTRACT.md).

- A diverged skill printing no finding is a pass, not a failure.

- Nothing outside the target skill directory was touched.

# Reference

- **Skill format**: `.agents/skills/<name>/SKILL.md` — one directory per skill.
- **Creation standard**: [mf-skills-create](../mf-skills-create/SKILL.md).
- **Contract source**: `packages/mf-skills/src/modules/skill/skill.module.ts` (`verifySkillFile`).
- **Output contract**: [output contract](https://github.com/montflow/montflow/blob/main/packages/mf-cli/CONTRACT.md).
