# Selection module

Which standalone skills a repo's `config.json → skills` selects. Sync and
doctor both judge a skill here, so the two can never disagree.

## Belongs here

- `candidateOf(name, markdown)` — a skill as a selector sees it: its name and
  its `groups:` frontmatter
- `matches(selector, skill)` — one selector: an exact name, a `*`/`?` glob,
  or `group:<name>`
- `verdictOf(config, skill)` — `selected`, `not-included`, or `excluded`
- `isEjected(config, name)` — `skills.eject`: the repo owns the skill
- `unmatchedSelectors(config, skills)` — one warning per selector that matches
  nothing
- `DESELECTED_REASON` — the reason text for each verdict that rules a skill out

## Rules

- **`include` first, then `exclude`.** An absent `include` selects every
  skill; a skill both lists match is excluded.
- **Only standalone skills are judged.** A skill a domain package ships
  follows that package; callers never pass one in.
- Pure functions: no file IO, no Effect.

## Does not belong here

- The `skills` config schema — `@montflow/cli` (`SkillsConfig`)
- Reading SKILL.md files — `../skill`, `../skill-store`, `../../apps/sync`
- Installing or deleting skills — `../../apps/sync`, `../../apps/doctor`
