---
"@montflow/cli": minor
"@montflow/mode": patch
---

`mf setup` always writes a one-line CLI-first rule to `AGENTS.md` and updates an outdated rule in place. The rule uses `mf` when `flake.nix` defines that command, and otherwise `bun run mf` or `npm exec -- mf`. Setup leaves the text around the rule unchanged, and a rerun does not change the file. When `AGENTS.md` is a symlink to a file inside the repository, setup writes the rule to that file and keeps the link.

`mf setup --check` reports whether `AGENTS.md` has the current rule without writing, and exits 1 when the rule is missing or stale.

Setup no longer accepts `--agents-md`, and the wizard no longer asks about `AGENTS.md`. Remove the flag from scripts, because setup now rejects it as an unknown flag.

The Mode skill lets agents reuse `mf` output within a task and rerun the command when the workspace or its artifacts change.
