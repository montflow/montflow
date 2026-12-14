# Sync apps module

`mf skills sync` — publish a montflow checkout's public skills into a
workspace skill store. The binary and the `/mf-skills sync` slash command share
this engine; neither front end owns a domain rule.

## Belongs here

- `runSync({ from, dir, check, invocation })` — copies `<from>/.agents/skills/`
  into `<dir>/.agents/skills/` as `<dir>/.agents/@montflow/config.json`
  selects, records what it installed in `<dir>/.agents/@montflow/lock.json`,
  and returns per-skill outcomes and selector warnings as data
- `isInternalSkill(markdown)` — the public/internal classification, delegating
  to the shared `Skill.hasMetadataFlag(markdown, 'internal')` nested-frontmatter
  reader
- **A diverged target is skipped.** A workspace's own copy — a target
  `SKILL.md` carrying `metadata.diverged: true` — is reported `skipped` with
  reason `diverged` and never copied or counted as drift; removing the flag
  brings it back under sync.
- `checkoutRoot(path)` / `skillsStoreDir(path, root)` — the default checkout
  and the `<root>/.agents/skills` store layout
- `DEFAULT_SYNC_INVOCATION` — the slash form, used when a caller does not name
  itself

## Rules

- **Outcomes are per skill** — `added`, `updated`, `unchanged`, `skipped` —
  each carrying `name`, `source`, `target`, and a per-file status list behind
  the verbose-only `files` field. A skip names its reason: `internal`,
  `cli-owned`, `ejected`, `excluded`, `not-included`, or `diverged`.
- **`config.json → skills` selects the standalone skills.** `eject` names
  skills the repo owns: never written. `include` (absent means all) then
  `exclude` decide the rest by name, `*`/`?` glob, or `group:<name>` against
  the source `groups:` frontmatter; a skill both match is `excluded`. The
  matcher is `../../modules/selection`. A selector that matches no standalone
  skill is a line in `warnings`, which the front ends print as `warning:`. A
  `config.json` that does not decode is a refusal.
- **Every skill sync writes or finds current is in `lock.json`**, keyed by
  `.agents/skills/<name>`, owned by `montflow`, with its tree hash. The lock is
  written once, after every skill, only when it changed; a new lock takes this
  build's montflow version, an existing one keeps its own.
- **Only bytes that differ are written.** A current skill is never rewritten,
  which is what makes sync idempotent.
- **One skill is all or nothing.** Every changed file is staged as a sibling
  temp first; only when all of them are staged are existing destinations copied
  to sibling backups and the temps renamed over them. A failed stage removes its
  temps and every directory it created (child before parent) and leaves the
  skill byte-identical; a failed backup or rename removes what this run already
  published, restores the backups, and leaves no `.tmp`/`.bak` behind.
- **A destination is never missing.** The backup is a copy, not a rename, so
  every existing destination stays at its path until the atomic rename that
  replaces it. A process death during publish leaves the old bytes in place
  instead of a missing `SKILL.md` and an orphaned `.bak`.
- **Skills are published sequentially.** A mid-run failure names the skills
  already applied before it, so a reader can tell what landed.
- **A target path never escapes the store.** The destination and every existing
  ancestor up to the canonical store root are resolved; a symlinked skill
  directory, file, or subdirectory pointing outside is refused before any
  write.
- **A source store with no skill is a refusal.** Directories without a
  `SKILL.md` are not skills, so filtering happens before "empty" is decided —
  an internal-only store still has `skipped` outcomes and is not empty.
- **Sync never deletes.** Target skills and target files absent from the
  source survive, and so does a skill the config deselects; sync only adds and
  overwrites. Deleting a deselected skill is `mf skills doctor`'s job: it
  removes a `montflow`-owned skill whose hash still matches its lock entry,
  and keeps an edited one with a warning (`../doctor`).
- **`check` mode writes nothing**, not even the lock. It computes the same
  outcomes and reports `drifted`; the front end turns that into exit code `1`.
- **CLI-owned skills are never synced.** A skill named as a `skill` entry in any
  `<checkout>/packages/*/artifacts.json` ships through that CLI's `doctor`; sync
  reports it `skipped` with reason `cli-owned`, so a workspace gets it only by
  installing that CLI.
- **Public means no `metadata.internal: true`.** The nested mapping is parsed
  directly because `Skill.parseSkillFile` flattens indented keys, so a
  top-level `internal` is not the same flag.
- **Refusals are displayable strings.** A missing source store names the
  invocation and `--source <checkout>` so the reader can type the fix.
- Self-contained Effect: provides its own `NodeFileSystem` / `NodePath` /
  `NodeCrypto`; no argv, no `process.cwd()`, no console output.

## Does not belong here

- Flag parsing and output records — `../cli` (B002)
- The `SKILL.md` grammar and file store — `../../modules/skill`,
  `../../modules/skill-store`
- Doctor's packaged-skill install/repair path — `../doctor`
