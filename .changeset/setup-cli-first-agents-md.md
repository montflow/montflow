---
"@montflow/cli": minor
---

`mf setup` always writes a one-line CLI-first rule to `AGENTS.md` and updates an outdated rule in place. The rule names the command the repository uses to run `mf`: `mf` when `flake.nix` defines it, otherwise `bun run mf` or `npm exec -- mf`. Setup leaves the text around the rule unchanged, and a rerun does not change the file.

`mf setup --check` reports whether `AGENTS.md` has the current rule without writing, and exits 1 when the rule is missing or stale.

Setup no longer accepts `--agents-md`, and the wizard no longer asks about `AGENTS.md`. Remove the flag from scripts: setup now rejects it as an unknown flag.
