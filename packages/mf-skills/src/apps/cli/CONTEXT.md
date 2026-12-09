# CLI app

Two front ends over one set of engines: the `mf skills` command (Bun +
`effect/cli`) and the OpenCode slash command of the same name. A hand-rolled
parser for the slash form, a `Command` tree for the binary, and nothing shared
below the parser.

The interactive menu is a different command: `/mf-skills`,
`../interactive/`.

## Belongs here

- `engines.apps.module.ts` — the operations (`list`, `load`, `verify`,
  `create`, `modify`, `remove`) plus `resolveListStatus` for
  `list --status valid|invalid`. Structured in, data out: no argv, no output.
- `rows.apps.module.ts` — the output schemas (`defineOutput`) and pure
  `data -> rows` builders; `respond` from `@montflow/cli` renders them under the
  [output contract](../../../../../apps/cli/CONTRACT.md) (`key=value` records by
  default, `--verbose` only adds fields, failures go to stderr with a `fix:` line)
- `command.apps.module.ts` — the domain command tree loaded by `apps/cli`
- `slash.apps.module.ts` — the `/mf-skills` parser, `run`, and `register`

## Rules

- **Engines know nothing about argv or output.** They take structured
  arguments, return data, and fail with a displayable string. That is what lets
  the binary and the slash command share behaviour rather than duplicate it.
- **The store is `SkillStore`.** Engines call the node-fs IO module directly;
  neither front end touches the filesystem.
- **`--target` (alias `--dir`) overrides the workspace root**, not the skills
  directory: the store always reads `<root>/.agents/skills`. Default is the
  working directory.
- **A failure is `checkFailed(message, fix)` (exit 1) or `usage(message, fix)`
  (exit 2).** The handler prints its records first, then fails; the contract
  writes `error:` and `fix:` to stderr so stdout stays parseable.
- **Verification is mechanical and pure.** `verify [name]` checks one skill or
  every skill under the root; a directory without a readable `SKILL.md` counts
  as invalid rather than aborting the run.
- **The slash parser is the binary's grammar.** Every known command validates
  its flags and positionals before running: a value flag with no value is
  usage, extra (or missing) positionals are usage, and boolean values are
  exactly `true|yes|on|1|y` and `false|no|off|0|n` (no case folding). A bare
  boolean may take the next token only when it is one of those literals, so
  `verify --verbose alpha` is `verbose: true` plus the name `alpha`. Malformed
  known commands return `Help` with `invalid: true`, which `run` fails with
  `USAGE`; bare or unknown commands stay successful help.
- **The lexer is `effect/cli`'s.** Any token starting with `-` except a bare
  `-` is a flag token, so `--description -x` is a missing value (and `-x` an
  unknown flag) rather than a value; `--` ends flag parsing and leaves the rest
  positional (`delete -- alpha`); empty quoted tokens survive (`--description
""` is a real empty value); a duplicated flag keeps its first value, as the
  binary does.
- **Relative paths resolve against the session directory.** `run` resolves
  every `--dir`, `--source`, and `--target` once with
  `path.resolve(cwd, value)` before any engine sees it, so a relative flag
  never falls through to the host process's launch directory. Engines receive
  absolute roots; an absent `--target` still means `cwd`.

## Does not belong here

- Skill shapes, codecs, and verification — `../../modules/skill/`
- File IO — `../../modules/skill-store/`
- Doctor — [../doctor](../doctor/CONTEXT.md)
- Sync classification, outcomes, and copying — [../sync](../sync/CONTEXT.md); the
  front ends only parse flags, resolve defaults, and render
- Dialog flows — [../interactive](../interactive/CONTEXT.md)
- Agentic sessions — [../sessions](../sessions/CONTEXT.md)

## Running

Run the unified CLI from the repository root.

```bash
bun run mf skills list
bun run mf skills verify <name>
```
