---
name: mf-mode-workspace-provider
description: "Author, register, and verify custom workspace/terminal providers (`workspace.open`, `agent.spawn`, `workspace.close`) and issue-tracker providers (`issue.create`, `issue.view`) for `mf-mode`. Use when setting up `workspace.json`, overriding a built-in preset, or adding a custom backend script."
id: 4b13dc169b13100e
author: montflow
version: 1.1.0
license: MIT
---

# When To Use

Use when:

- `mf mode workspace resolve` or `mf mode issue resolve` halts because no `workspace.json` is configured.
- A developer or team wants to register a custom terminal multiplexer (for example tmux, Zellij, WezTerm, Ghostty) or issue tracker (for example Jira, Shortcut, GitLab, Linear API) behind `mf-mode`.
- You need to partially override one slot of a built-in preset (`herdr-app`, `herdr-tui`, `github`, `linear`) without replacing the rest.

# Pipeline

## 1. Choose Config Scope

`mf mode` merges two files (repo wins over global):

- **Global personal default**: `~/.config/montflow/workspace.json` (or `$XDG_CONFIG_HOME/montflow/workspace.json`, or `$MF_MODE_WORKSPACE_CONFIG`).
- **Repo config (git-tracked, project-specific)**: `mode.workspace` in `.agents/@montflow/config.json`. It takes the same fields as the global file without `version`, and its relative paths resolve from `.agents/@montflow/`.

Put personal terminal preferences in the global file and repo-specific tracker, `worktree.shell` / `worktree.bootstrap`, and shared team scripts in the git-tracked repo file. For guided repository onboarding, use the `mf-mode-workspace-configuration-setup` skill first.

## 2. Start from Built-In Presets or `extends`

Both config files require `"version": 1` and support `"extends"` (a preset name, a config file path, or an array applied left to right):

- Built-in workspace presets: `herdr-app` (`hc`), `herdr-tui` (`herdr`)
- Built-in issue presets: `github` (`gh`), `linear` (`linear`)

Minimal global config using built-in presets:

```json
{
  "version": 1,
  "extends": ["herdr-app", "github"]
}
```

Partial override (inherit `herdr-app` and `github`, replace only `agent.spawn`):

```json
{
  "version": 1,
  "extends": ["herdr-app", "github"],
  "workspace": {
    "spawn": { "script": "./scripts/custom-spawn.sh" }
  }
}
```

## 3. Write Custom Provider Scripts

Any slot can point to an executable script (`./relative/to/config.json`, `~/...`, `/abs/path`) or a binary on `PATH`:

| Domain      | Slot              | CLI command              | Key env inputs                                                                                                    |
| ----------- | ----------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `workspace` | `workspace.open`  | `mf mode workspace open` | `MF_MODE_NAME` (validated), `MF_MODE_LABEL` (same as `MF_MODE_NAME`), `MF_MODE_FOLDER_SLUG` (`/` flattened to `-`), `MF_MODE_BRANCH` (when auto-created), `MF_MODE_CWD`, `MF_MODE_FOCUS` (`0`/`1`), `MF_MODE_SPACE` |
| `workspace` | `agent.spawn`     | `mf mode workspace spawn`| Same as `open`, plus `MF_MODE_COMMAND`, `MF_MODE_ARGS_JSON`, `MF_MODE_HARNESS` (the harness launched; unset with `--command`), `MF_MODE_PROMPT` (only with `--command`; otherwise the prompt is already the last entry of the argv) (command and args also passed after `slot.args`) |
| `workspace` | `workspace.close` | `mf mode workspace close`| `MF_MODE_CWD`, `MF_MODE_WORKSPACE_ID` (id also passed as first arg after `slot.args`)                             |
| `issue`     | `issue.create`    | `mf mode issue create`   | `MF_MODE_ISSUE_TITLE`, `MF_MODE_ISSUE_BODY`, `MF_MODE_ISSUE_LABELS`, `MF_MODE_ISSUE_ASSIGNEES`, `MF_MODE_ISSUE_REPO`, `MF_MODE_ISSUE_TEAM` |
| `issue`     | `issue.view`      | `mf mode issue view`     | `MF_MODE_ISSUE_ID`, `MF_MODE_ISSUE_REPO` (id also passed as first arg after `slot.args`)                          |

`mf mode workspace resolve` validates `--name` at the CLI boundary with Effect Schema (`^[a-z0-9]+(-[a-z0-9]+)*$` or `^[0-9]+/[a-z0-9]+(-[a-z0-9]+)*$`). Custom scripts and presets stay format-agnostic: receive `MF_MODE_NAME` and apply it directly as the workspace/space label without re-validating the naming grammar.

Every slot script also receives:

- `MF_MODE_SLOT`, `MF_MODE_DOMAIN`, `MF_MODE_PROVIDER`, `MF_MODE_PROVIDER_LABEL`, `MF_MODE_ROOT`
- Any extra `env` keys declared on the domain or slot in `workspace.json`

Output contract:

- Exit `0` on success; non-zero fails the `mf mode` command with stderr/stdout surfaced.
- Stdout may be plain text or a JSON object:
  - Workspace slots JSON: `{"id": "...", "space": "...", "message": "..."}`
  - Issue slots JSON: `{"id": "PROJ-42", "title": "...", "state": "OPEN", "url": "https://...", "body": "...", "labels": [], "assignees": []}`

### Example: custom tmux workspace provider

```bash
#!/usr/bin/env bash
set -euo pipefail
tmux new-window -d -c "$MF_MODE_CWD" -n "$MF_MODE_NAME"
printf '{"id":"%s","message":"opened tmux window"}\n' "$MF_MODE_NAME"
```

### Example: custom issue provider

```bash
#!/usr/bin/env bash
set -euo pipefail
case "${1:-}" in
  create)
    # Call your tracker CLI/API using MF_MODE_ISSUE_TITLE and MF_MODE_ISSUE_BODY
    printf '{"id":"CUSTOM-1","title":"%s","state":"OPEN","url":"https://tracker.local/CUSTOM-1"}\n' "$MF_MODE_ISSUE_TITLE"
    ;;
  view)
    printf '{"id":"%s","title":"Example","state":"OPEN","url":"https://tracker.local/%s"}\n' "$MF_MODE_ISSUE_ID" "$MF_MODE_ISSUE_ID"
    ;;
esac
```

Make every custom script executable:

```bash
chmod +x ./scripts/tmux-open.sh ./scripts/custom-issue.sh
```

## 4. Register Custom `name` and `label`

Assign a custom `name` (slug) and `label` (display name surfaced by `mf mode workspace resolve` and `mf mode issue resolve`):

```json
{
  "version": 1,
  "workspace": {
    "name": "tmux-dev",
    "label": "Tmux Dev Session",
    "open": { "script": "./scripts/tmux-open.sh" },
    "spawn": { "script": "./scripts/tmux-spawn.sh" },
    "close": { "script": "./scripts/tmux-close.sh" }
  },
  "issue": {
    "name": "custom-tracker",
    "label": "Team Issue Tracker",
    "create": { "script": "./scripts/custom-issue.sh", "args": ["create"] },
    "view": { "script": "./scripts/custom-issue.sh", "args": ["view"] },
    "env": { "TRACKER_PROJECT": "CORE" }
  }
}
```

## 5. Verify and Smoke Test

Validate schema, `extends` resolution, preset names, and binary/script permissions ([output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md)):

```bash
mf mode workspace verify
mf mode workspace resolve --verbose
mf mode issue resolve --verbose
```

Preview resolved commands without side effects before live execution:

```bash
mf mode workspace open --name "52/smoke-check" --cwd "$PWD" --dry-run
mf mode issue create --title "Smoke check" --dry-run
```

Fix every error reported by `mf mode workspace verify` (missing scripts, missing `+x` bit, broken `extends` paths, unknown presets) before finishing.

# Reference

- Config schema and presets: `packages/mf-mode/src/modules/workspace/workspace.module.ts`
- Verification and execution engines: `packages/mf-mode/src/apps/cli/workspace-engines.apps.module.ts`
- Commands: `mf mode workspace verify`, `mf mode workspace resolve`, `mf mode workspace open`, `mf mode workspace spawn`, `mf mode workspace close`, `mf mode issue resolve`, `mf mode issue create`, `mf mode issue view`
