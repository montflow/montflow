![@montflow/skills: Install, verify, and sync the skills your agents load.](assets/banner.svg)

# @montflow/skills

`mf skills` checks, lists, and edits the skills in
`.agents/skills/<slug>/SKILL.md`, and copies Montflow's public skills into your
repository. The package also ships the Effect primitives behind the command.

## When to use it

- You want to check that every `SKILL.md` in your repository has the right shape.
- You want Montflow's public skills in your repository, and you want to keep them current.
- You want an agent to write or edit a skill without shelling out.
- You build tools on the `Skill` schema with Effect.

## Get started

Install the tool. Setup names tools with `--domains`:

```bash
mf setup --domains skills
```

List the skills this package ships, then verify one. `verify` prints one row
per finding, so a passing skill prints `0 rows`:

```text
$ mf skills list --name 'mf-skills-*' --fields name
name=mf-skills-create
name=mf-skills-modify
name=mf-skills-sync

$ mf skills verify mf-skills-create --human
NAME  FIELD  MESSAGE
----  -----  -------
0 rows
```

`doctor --check` reports the state of every installed skill without writing:

```text
$ mf skills doctor --check
kind=skill name=mf-skills-create status=ok state=managed detail="up to date" target=…/.agents/skills/mf-skills-create
kind=skill name=mf-skills-modify status=ok state=managed detail="up to date" target=…/.agents/skills/mf-skills-modify
kind=skill name=mf-skills-sync status=ok state=managed detail="up to date" target=…/.agents/skills/mf-skills-sync
kind=skill name=adding-to-changelog status=ok state=user detail="not installed by montflow; never touched" target=…/.agents/skills/adding-to-changelog
…
```

## Reference

Every command, flag, and output field is in the [command reference](CLI.md).
The [skills wiki](wiki/index.md) covers the skill store, its format, and
`mf skills sync`.

### What the package holds

Effect-first skill primitives for OpenCode: the `Skill` Schema Class (schema
and type in one), the skill store, slug helpers (`isValidName`, `slugify`), the
`mf skills` command, native skill registration, and the `skill_create` and
`skill_modify` dispatch tools.

Skills live in the regular `.agents/skills/<slug>/SKILL.md` location. This
package only inspects and modifies them.

### Surfaces

```bash
mf skills list --fields name,description   # the binary, scriptable
/mf-skills <subcommand> …                 # the same command in the OpenCode host
```

Output and exit codes follow the [output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md).

Subcommands: `doctor`, `list`, `show`, `verify [name]`, `create`, `modify`,
`delete`, `sync`. `list` accepts `--status valid|invalid` to keep only skills
whose `SKILL.md` passes or fails verification. `verify` checks each `SKILL.md`
against its ownership class (`Skill.verifySkillFile`): montflow skills
(`mf-*`) must satisfy the full standard, while generic and vendored
skills only have to exist. A montflow skill carrying `metadata.diverged: true`
in its frontmatter is exempt from the standard. `verify` prints no finding for
it, and the interactive menu hides `Transform to standard`. `verify` prints one
`name=<skill> field=<field> message=<text>` record per finding and exits 1 when
a skill fails. Store commands
accept `--dir` to target a workspace root other than the working directory;
`sync` instead takes `--source`/`--target` (see [Sync](#sync)).

Agentic create, modify, and transform dispatch a native OpenCode session
instead of running a child agent inline: the command names the session id and
unwinds, the session writes the `SKILL.md`, and a settle watcher re-encodes the
result and reports the outcome. Agents call them through `skill_create` and
`skill_modify`.

### Sync

`sync` copies every public skill from a montflow checkout into a workspace:

```bash
mf skills sync --source <checkout> --target <workspace-root> [--check]
```

- `--target` is the workspace root; skills land in `<root>/.agents/skills/<name>/`.
  Sync is project-local only. Never install machine-wide.
- `--source` names the checkout to copy from, defaulting to the montflow
  checkout the package runs from.
- `--from` and `--dir` remain aliases for `--source` and `--target`; when both
  a canonical flag and its alias are given, the canonical one wins.
- Public means the `SKILL.md` frontmatter does not carry
  `metadata.internal: true`. Internal skills (for example `mf-skills-sync`) are
  skipped, reported, and never copied.
- The workspace's `.agents/@montflow/config.json` `skills` key selects what
  lands. `include` (absent means every skill) then `exclude` take names, `*`/`?`
  globs, or `group:<name>` matching the `groups:` frontmatter; a skill both
  match is excluded (`reason=excluded` or `reason=not-included`). `eject` names
  skills the repo owns: never written (`reason=ejected`). A selector that
  matches nothing prints a `warning:` line. A skill a tool package ships
  (`reason=cli-owned`) comes only from that package's `doctor`, whatever
  `include` says.
- Every skill sync writes or finds current is recorded in
  `.agents/@montflow/lock.json` as owned by `montflow`. Sync never deletes:
  `mf skills doctor` removes a synced skill the config deselects, unless it was
  edited.
- A target skill carrying `metadata.diverged: true` is the workspace's own
  copy: sync leaves it alone (reported `outcome=skipped reason=diverged`) and never counts
  it as drift. It stops receiving upstream updates until the flag is removed.
- Each skill directory is copied whole (`SKILL.md`, plus `CHANGELOG.md`,
  `GATES.md`, and any other file when present), and unrelated skills at the
  target are left untouched.
- Output is one `name=<skill> outcome=<outcome> reason=<reason>` record per
  source skill; `outcome` is `added`, `updated`, `unchanged`, or `skipped`.
- `--check` prints the same records, writes nothing, and exits `1` on drift,
  with `error: drift: …` and a `fix:` line on stderr.
- The global `--verbose` adds the `files`, `source`, and `target` fields.

### Packaged skills

`doctor` installs three skills into the repo's `.agents/skills/`. The first
two let an agent author skills without shelling out:

- `mf-skills-create`
- `mf-skills-modify`
- `mf-skills-sync`, the internal sync flow. Sync never copies it into another
  workspace.

Agentic sessions inject the first two (`Skill.GENERATION_REQUIREMENTS` and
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

### Status

Version `1.0.0`, published as `@montflow/skills`. Bun and a local-path
OpenCode install load the `.ts` files directly through the `bun` export
condition. `build` bundles `dist/`, which the `import` and `default`
conditions load. Run `bun install` from the
repo root for dependencies, then `turbo` `test` and `ts:check` cover this
package like the rest.
