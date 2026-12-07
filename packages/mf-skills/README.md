# @montflow/skills

Effect-first skill primitives for OpenCode — the `Skill` Schema Class (schema
and type in one), the skill store, slug helpers (`isValidName`, `slugify`), the
`mf skills` command, native skill registration, and the `skill_create` /
`skill_modify` dispatch tools.

Skills live in the regular `.agents/skills/<slug>/SKILL.md` location —
this package only inspects and modifies them.

## Surfaces

```bash
mf skills <subcommand> …      # the binary — scriptable, real exit codes
/mf-skills <subcommand> …     # the same command in the OpenCode host
```

Subcommands: `doctor`, `list`, `show`, `verify [name]`, `create`, `modify`,
`delete`, `sync`. `list` accepts `--status valid|invalid` to keep only skills
whose `SKILL.md` passes or fails verification. `verify` checks each `SKILL.md`
against its ownership class (`Skill.verifySkillFile`): montflow skills
(`mf-*`) must satisfy the full standard, while generic and vendored
skills only have to exist. A montflow skill carrying `metadata.diverged: true`
in its frontmatter is exempt from the standard — `verify` reports it as
`✓ diverged`, and the interactive menu hides `Transform to standard`. The CLI
exits non-zero when a skill fails. Store commands
accept `--dir` to target a workspace root other than the working directory;
`sync` instead takes `--source`/`--target` (see below).

Agentic create, modify, and transform dispatch a native OpenCode session
instead of running a child agent inline: the command names the session id and
unwinds, the session writes the `SKILL.md`, and a settle watcher re-encodes the
result and reports the outcome. Agents call them through `skill_create` /
`skill_modify`.

## Sync

`sync` copies every public skill from a montflow checkout into a workspace:

```bash
mf skills sync --source <checkout> --target <workspace-root> [--check] [--verbose]
```

- `--target` is the workspace root; skills land in `<root>/.agents/skills/<name>/`.
  Project-local only — never install machine-wide.
- `--source` names the checkout to copy from, defaulting to the montflow
  checkout the package runs from.
- `--from` and `--dir` remain aliases for `--source` and `--target`; when both
  a canonical flag and its alias are given, the canonical one wins.
- Public means the `SKILL.md` frontmatter does not carry
  `metadata.internal: true`. Internal skills (e.g. `mf-skills-sync`) are
  skipped, reported, and never copied.
- A target skill carrying `metadata.diverged: true` is the workspace's own
  copy: sync leaves it alone (reported `Skipped (diverged)`) and never counts
  it as drift. It stops receiving upstream updates until the flag is removed.
- Each skill directory is copied whole — `SKILL.md`, plus `CHANGELOG.md`,
  `GATES.md`, and any other file when present — and unrelated skills at the
  target are left untouched.
- Outcomes are grouped as `Created`, `Updated`, `Unchanged`, and `Skipped`,
  with a count line; `--check` adds `✓ current.` or a `✗ drift` line.
- `--check` reports the same outcomes, writes nothing, and exits `1` on drift.
- `--verbose` adds one line per file under the skill it came from.

## Packaged skills

`doctor` installs two skills into the repo's `.agents/skills/` so an agent can
author skills without shelling out:

- `mf-skills-create`
- `mf-skills-modify`

Agentic sessions inject these (`Skill.GENERATION_REQUIREMENTS` /
`MODIFICATION_REQUIREMENTS`). The package ships them under `skills/` and embeds
them for the compiled binary; regenerate the embed after editing them with
`bun run --cwd packages/mf-skills generate:payload`.

```typescript
import { Skill } from '@montflow/skills';
import { Effect } from 'effect';

const program = Effect.gen(function* () {
  const skill = yield* Skill.decodeUnknown({
    id: 'adversarial-review',
    name: 'adversarial-review',
    description: 'Hostile, bug-hunting code review.',
    skillId: 'a1b2c3d4e5f6a7b8',
    author: 'montflow',
    version: '1.0.0',
    license: 'MIT',
    groups: ['testing'],
    dependencies: [],
    body: 'Assume the code is broken. Prove otherwise.',
  });
  return Skill.encode(skill);
});
```

## Status

Boilerplate (`0.0.1`, private). Source-only — no build step: a local-path
OpenCode install loads the `.ts` files directly. Run `bun install` from the repo
root for dependencies, then `turbo` `test` / `ts:check` cover this package like
the rest.
