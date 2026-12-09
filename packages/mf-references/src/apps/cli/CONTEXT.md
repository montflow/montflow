# References CLI app

The `mf references` command and the `/mf-references` slash command: register,
materialize, and verify third-party reference clones. A reference lives at
`.agents/@montflow/references/<slug>/REFERENCE.md`; its plain clone lives at
`.agents/@montflow/references/<slug>/source`.

## Verbs

- `doctor` — verify and repair the workspace scaffolding, registry, and packaged
  skills (`--check` reports without writing).
- `list` — every entry with clone presence and purpose (`--status installed|missing`).
- `show <name>` — one entry's `REFERENCE.md` bytes.
- `verify [<name>|--all] [--clones]` — committed store bytes, plus local clone
  state with `--clones`; non-zero on any issue.
- `add <url> [--name <slug>] [--ref <ref>] [--purpose <text>]` — register and
  clone one https URL; a registered URL routes to `update`.
- `update <name|url>|--all [--force] [--ref <commit|tag|branch>|--latest|--wizard]`
  — refresh one entry or `--all` by name or URL. `--ref <commit|tag|branch>`
  writes the resolved pin to `REFERENCE.md` (validated against the remote first)
  and refreshes; `--latest` removes the `ref:` line so the entry follows the
  tracked branch; `--wizard` (or a bare `update <name>` in a terminal) prompts
  for a specific commit or latest. `--ref`, `--latest`, and `--wizard` are
  mutually exclusive; `--wizard --all` is a usage error; `--ref`/`--latest`
  with `--all` apply to every entry. A `--ref`/`--latest`/`--wizard` run reports
  the `REFERENCE.md` change in the `ref-old` and `ref-new` fields and leaves it
  **uncommitted** for review.
- `sync <name>|--all` — materialize missing clones or repair local checkouts;
  never writes the store.
- `status [<name>] [--fetch]` — clone state per entry; `--fetch` adds
  behind/ahead. A recorded `ref:` that is a branch fills `tracking=<branch>`;
  a commit or tag fills `pin=<sha7>` (and the full 40-hex `pin-sha` with
  `--verbose`).
- `remove <name> [--keep-clone]` — unregister one entry.

Every verb takes `--dir <root>` (defaults to the working directory). Output
follows the [output contract](../../../../../apps/cli/CONTRACT.md): `key=value`
records by default, plus the global `--verbose`, `--json`, `--human`,
`--fields`, and `--count`; `show` prints the entry's bytes unchanged. Failures
go to stderr as `error:` plus a `fix:` line.

## Belongs here

- `engines` — headless operations returning domain results over the lifecycle,
  never text
- `outputs` — each verb's output schema and the pure `result -> records` mappers
- `command.apps.module.ts` — `defineCommand` flags, `checkFailed`/`usage` failures
- `update-wizard` — the interactive target prompt (TTY-gated, io injectable for
  headless tests)
- `slash` — the hand-rolled `/mf-references` parser over the same engines

## Does not belong here

- Store shape, decoding, and writes — `modules/reference` + `services/reference-store`
- Git ownership, dirty, and ref-resolution logic — `modules/git`
- CI-safe registry and clone verification — `modules/verifier`
- Scaffolding and packaged-skill verification — `apps/doctor`
