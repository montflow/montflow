---
name: mf-mode-workspace-configuration-setup
description: "Analyze a repository and walk the user through setting up the git-tracked `mode.workspace` key of `.agents/@montflow/config.json` (worktree shell, bootstrap commands, issue tracker) and personal `~/.config/montflow/workspace.json` (workspace/terminal provider). Use when `mf-mode` halts on missing workspace config or when onboarding a repository."
id: 9a69724b2ba4edc6
author: montflow
version: 1.1.0
license: MIT
---

# When To Use

Use when:

- `mf mode workspace resolve` or `mf mode issue resolve` halts with `HALT:` because no workspace configuration exists (or a required domain is missing).
- Onboarding a repository so new worktrees are automatically created at `<repo>/<type>/<issue>-<slug>` and fully bootstrapped (shell environment, dependency install, codegen, CLI sync) before any agent starts.
- Auditing or updating an existing `mode.workspace` in `.agents/@montflow/config.json` or `~/.config/montflow/workspace.json`.

# Pipeline

## 1. Understand the Two Config Scopes

`mf mode` merges two files (repo config overrides global defaults):

1. **Git-tracked repo config** (`mode.workspace` in `.agents/@montflow/config.json`): committed to the repository. Holds project-specific settings shared by every developer and agent — `worktree.shell`, `worktree.bootstrap`, repo `issue` tracker config, and any repo-shared custom scripts. Never git-ignore `config.json`.
2. **Global personal default** (`~/.config/montflow/workspace.json`, or `$XDG_CONFIG_HOME/montflow/workspace.json`, or `$MF_MODE_WORKSPACE_CONFIG`): stays on the developer's machine. Holds personal terminal/workspace provider preferences (`herdr-app`, `herdr-tui`, or custom scripts) and default issue tracker.

Do not commit personal terminal preferences into `mode.workspace`, and do not put project-specific build/install commands into `~/.config/montflow/workspace.json`.

## 2. Inspect the Repository First

Analyze the checkout before asking the user any questions:

1. **Shell / environment wrappers:**
   - `flake.nix` → `worktree.shell: ["nix", "develop", "--command"]` (never chain `nix develop && ...`, which opens an interactive subshell and hangs).
   - `.envrc` → check if `direnv exec .` is required.
   - `mise.toml` / `.tool-versions` / `devbox.json` → note required wrapper or install step.
2. **Dependencies and build / bootstrap steps:**
   - `bun.lock` / `package.json` → `["bun", "install"]` (plus any workspace build, `mf-doctor`, or codegen script listed in `package.json` / `AGENTS.md`).
   - `pnpm-lock.yaml` → `["pnpm", "install"]`; `package-lock.json` → `["npm", "ci"]`; `yarn.lock` → `["yarn", "install"]`.
   - `Cargo.toml` → `["cargo", "fetch"]` or `["cargo", "build"]`.
   - `pyproject.toml` / `uv.lock` → `["uv", "sync"]` or `["poetry", "install"]`.
   - `go.mod` → `["go", "mod", "download"]`.
   - Read `AGENTS.md`, `README.md`, `Makefile`, and `package.json` scripts for mandatory post-checkout steps (for example `mf-doctor`, schema codegen, `lefthook install`, or env setup).
3. **Issue tracker:**
   - Check `git remote -v` (`github.com` → `github` preset via `gh`) and existing issue links in `AGENTS.md` / `README.md` (`linear` preset via `linear`, or custom script).
4. **Developer's local terminal tools (when `~/.config/montflow/workspace.json` is absent):**
   - Probe installed binaries (`hc`, `herdr-app`, `herdr`, `tmux`, `gh`, `linear`, `nix`).

## 3. Confirm Ambiguities with the User Once

Present the detected repo config and personal config concisely and ask **once** for anything you could not determine from the files:

- Confirm the ordered `worktree.bootstrap` steps (and ask if any extra post-worktree steps are required, such as copying `.env` templates, running migrations, or running repo verification/sync CLIs).
- Confirm the repository's issue tracker (`github`, `linear`, or custom script).
- If `~/.config/montflow/workspace.json` does not exist yet, ask which workspace/terminal provider they use (`herdr-app`, `herdr-tui`, or a custom provider script via the `mf-mode-workspace-provider` skill).

## 4. Write the Config Files

### Repo config (`mode.workspace` in `.agents/@montflow/config.json`, git-tracked)

Add the `mode.workspace` key and keep every other key of `config.json`. The repo slice has no `version` field. Relative `extends` and `script` paths resolve from `.agents/@montflow/`.

```json
{
  "$schema": "../../node_modules/@montflow/cli/config.schema.json",
  "mode": {
    "workspace": {
      "extends": "github",
      "worktree": {
        "shell": ["nix", "develop", "--command"],
        "bootstrap": [
          ["bun", "install"],
          { "name": "sync mf artifacts", "cmd": ["bun", "run", "mf-doctor"] }
        ]
      }
    }
  }
}
```

- `worktree.shell` is optional. When set, every step in `worktree.bootstrap` runs as `[...shell, ...cmd]` inside the new worktree directory.
- Each entry in `worktree.bootstrap` is either an argv array (`["bun", "install"]`) or `{ "name": "...", "cmd": ["..."] }`.
- Steps run sequentially in `<worktreePath>` right after `mf mode workspace open` or `mf mode workspace spawn` creates a new worktree, and before the workspace opens or an agent starts. Any non-zero exit halts loudly.

### Global personal default (`~/.config/montflow/workspace.json`)

```json
{
  "version": 1,
  "extends": ["herdr-app", "github"]
}
```

## 5. Verify and Prove Before Resuming Work

Run all four checks ([output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md)) and fix every error they report:

```bash
mf mode workspace verify
mf mode workspace resolve --verbose
mf mode issue resolve --verbose
mf mode workspace bootstrap --dry-run
```

If the user wants a custom terminal multiplexer or issue-tracker script beyond the built-in presets (`herdr-app`, `herdr-tui`, `github`, `linear`), load the `mf-mode-workspace-provider` skill next.

# Reference

- Config schema and halt contract: `packages/mf-mode/src/modules/workspace/workspace.module.ts`
- Bootstrap and verification engine: `packages/mf-mode/src/apps/cli/workspace-engines.apps.module.ts`
- Custom backend authoring skill: `mf-mode-workspace-provider`
- Commands: `mf mode workspace verify`, `mf mode workspace resolve`, `mf mode workspace bootstrap`, `mf mode workspace open`, `mf mode workspace spawn`, `mf mode issue resolve`
