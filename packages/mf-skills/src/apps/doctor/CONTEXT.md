# Doctor apps module

`mf skills doctor` — install and keep current the skills an agent needs to
author and modify skills. Inside OpenCode, the same command is `/mf-skills doctor`.

## Belongs here

- `runDoctor(root, { check, invocation })` — checks `<root>/.agents/skills/`
  against the package payload and, unless `check`, repairs what it finds; it
  also retires the standalone skills `config.json` no longer selects
- `readPayload(fs, path, name, shippedDir)` — the payload for one skill, with
  its origin (`package` or `embedded`); undefined when neither source has it
- `doctorMessage(result)` — the full per-skill report
- `SKILL_NAMES` / `installedSkillDir` / `shippedSkillsDir` — identities and paths
- `embedded-payload.generated.ts` — the payload, generated (see below)

## Rules

- **Two checks per skill, not one.** _Presence_ — is it installed at all — is
  the obvious failure. _Freshness_ — do its bytes still match the package —
  matters just as much: a stale `SKILL.md` teaches an agent rules the verifier
  no longer enforces, and that fails later and further from the cause.
- **The payload has two sources, and the filesystem wins.** `readPayload`
  prefers a readable package directory and falls back to
  `EMBEDDED_SKILL_PAYLOAD`. Preferring disk means editing a skill in a source
  checkout takes effect with no regeneration step.
- **`check` mode never writes.** `doctor --check` exposes a read-only answer.
- **`invocation` is threaded into the report.** The binary prints one
  `kind= name= status= state= detail= target=` record per skill and, when unhealthy,
  `fix: mf skills doctor` on stderr; the slash command's report reads
  `Run: /mf-skills doctor`. One needs a leading slash and one must not have it.
- **Statuses are per skill** — `ok`, `missing`, `stale`, `mismatched`,
  `installed`, `repaired`, `removed` — and the aggregate is `ok` / `repaired` /
  `drifted`. `repaired`, `installed`, and `removed` count as usable: doctor
  fixed it. Each record also carries the shared engine's `state`: `managed`,
  `edited`, or `orphan`. A skill in `.agents/skills/` that neither the lock
  nor the manifest names prints last as `state=user` and is never touched.
  The manifest's `retired` list counts as naming it: the engine retires that
  copy as an orphan even without a lock entry.
- **Deselected standalone skills are retired.** A `lock.json` entry owned by
  `montflow` (written by `mf skills sync`) whose skill `skills.include` /
  `skills.exclude` no longer selects, judged by the installed `groups:`, is
  handed to the engine as an orphan: `--check` reports it as drift, repair
  deletes it and drops its lock entry when its hash still matches, and keeps
  it with a warning when it was edited. A skill in `skills.eject` is never
  retired. Domain skills ignore the selection: this doctor installs exactly
  its manifest whatever `include` says.
- Self-contained Effect: the shared engine provides `NodeFileSystem` /
  `NodePath` / `NodeCrypto`.

## The embedded payload

`embedded-payload.generated.ts` holds the `skills/` files verbatim, written by
`bun run generate:payload` (`scripts/generate-embedded-skills.ts`, which
`generate:payload` runs during the package build). Under `bun build --compile` the package
directory does not exist at runtime, so without it the binary could neither
install nor verify the skills.

A stale embed is the dangerous failure, so `tests/embedded-payload.test.ts`
asserts the embed equals `skills/` byte for byte. Regenerate after any edit:

```bash
bun run --cwd packages/mf-skills generate:payload
```

## Does not belong here

- Command parsing/output — `../cli`
- Skill file reads/writes — `../../modules/skill-store`
