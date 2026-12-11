# montflow

Skills, stores and CLIs for agentic development, checked by machines.

## Installation

Run setup from the root of a Git repository. Install either Node.js 22 or newer
with npm, or Bun. Setup adds the CLI and selected domain packages to the repository.

### Manual

Start the wizard with one of these commands.

```bash
npx @montflow/cli setup
bunx @montflow/cli setup
mf setup                  # if mf is already on PATH
```

The wizard shows available domains and existing configuration. Choose the
domains and any optional wiring, then review the plan before applying it.

### Agentic

Paste this prompt into your coding agent from the repository root.

```text
Set up Montflow in this Git repository. Use npx --yes @montflow/cli setup
or bunx @montflow/cli setup as the launcher for every step below.

1. Run the launcher with --help and with --list --json. Use the results to
   identify available domains, prerequisites, and existing configuration.
2. Ask me which domains and optional settings I want. Preserve my existing
   configuration unless I request a change. Include choices for AGENTS.md
   and the Claude Code skills link where relevant.
3. Run --plan --domains <comma-separated domains> --json with the agreed
   flags. Show me the plan, including dependencies and changes to repo files.
4. Apply the same choices with --apply in place of --plan, keeping --json.
   Use the returned records to report any failed steps and the verification
   results. Show git status after setup and leave the changes for review.
```

### Domains and options

| Domain | Setup and verification |
| --- | --- |
| `skills` | Install and verify packaged skills in `.agents/skills/`. Use `--skills-source <checkout>` to sync standalone skills from a local Montflow checkout. Use `--claude-skills` to link Claude Code to the store. |
| `prompts`, `profiles` | Install and verify the selected package's shipped artifacts and store. |
| `mode` | Install Mode's skills, profiles, principles, and playbooks. Includes `skills`, `profiles`, `principles`, and `playbooks`. Use `--role feature=codex:gpt-5.5` to set a role, harness, and model. Use `--workspace herdr-app\|herdr-tui` and `--issue github\|linear` to set providers. Install the corresponding harness and provider binaries separately. Setup verifies the roles and merged provider configuration. |
| `principles`, `playbooks` | Include Mode, which ships both stores. Verify their contents and playbook dependencies, including extension artifacts. |
| `references` | Include `skills`, initialize the store, and add its clone ignore rule. Use `--reference <https-url> --reference-purpose <sentence>` to register and materialize a clone. Set `--reference-ref <ref>` to pin a commit, tag, or branch. A new entry defaults to the cloned HEAD. Use `--sync-references` to repair and verify all local clones. |
| `worktree` | Add worktree hydration to `package.json` postinstall and verify the hook and worktree config. Use `--worktree-copy <glob>` for git-ignored local files and `--worktree-bootstrap '<JSON argv array>'` for commands run by hydration. |
| `wiki` | Verify the root and package wikis. This domain does not generate pages. |

Use `--agents-md` to append Montflow instructions to `AGENTS.md`. Use
`--pm npm` or `--pm bun` to override package manager detection. Setup installs
packages without running lifecycle scripts. The worktree hook runs on future
installs that enable those scripts.

### Update or repair

Update `@montflow/cli` and the selected `@montflow/*` dependencies with the
repository's package manager. Rerun setup with the same choices to repair and
verify the stores, or select more domains to add them. Setup preserves
user-owned artifacts and repairs files owned by the installed packages.

#### Detach the retired OpenCode model-fallback plugin

If you use Montflow's model-fallback plugin, remove its OpenCode registration
before upgrading to a version that drops the package.

1. Open the `opencode.jsonc` or `opencode.json` where you registered the plugin.
   See [OpenCode configuration locations](https://opencode.ai/docs/config/#locations).
2. In the `plugins` list, remove the entry for `@montflow/model-fallback` or the
   local path to `packages/mf-model-fallback`. If the entry is an object, save
   any legacy `options` you want to keep before removing it.
3. Restart OpenCode after updating Montflow.

Your saved chain stays in `.agents/@montflow/model-fallback/config.json`.
You can archive or remove it yourself. You can also remove the old
`.agents/@montflow/prompts/mf-model-fallback-setup.json` if it is still present.

## Standalone and CLI-owned artifacts

Every artifact is one of two kinds:

- **Standalone** skills live in montflow's `.agents/skills/` and work without
  any CLI (`i-have-adhd`, `executing-skills`, `grilling`, …).
  `mf skills sync` copies these.
- **CLI-owned** artifacts live in the package that needs them, under
  `packages/mf-<cli>/{skills,profiles,prompts,principles,playbooks}`, and are
  named after it (`mf-skills-create`, `mf-profiles-bookkeeper`,
  `mf-mode-arena`). Only that CLI's `doctor` installs them, so a repository
  gets them only when it installs that utility.

## Start a task

```text
/mf-mode fix the flaky retry test in packages/api and open a PR
/mf-mode add a CSV export to the reports page
```

How a task runs, and how to pick the harness and model for each kind of
subagent, is in the [`mf-mode` README](packages/mf-mode/README.md).

## How it works

Every store lives under `.agents/` in your repository. Skills sit in
`.agents/skills/<name>/SKILL.md`. Every other store sits in
`.agents/@montflow/<domain>/`. Each package declares what it ships in
`payload.json`, and its `doctor` installs that payload. `doctor --check`
reports drift without writing. `verify` checks the shape of every file.

mf-mode is a loop an agent runs over those stores:

1. Restate the goal and the smallest change that meets it.
2. Match a playbook (`mf playbooks list`, `mf playbooks <name>`) and copy
   its steps into the todo list.
3. Route work to `mf-mode-*` skills by trigger: architect, swarm, arena,
   interrogate, unslop, no-comments and others.
4. Read each principle it applies (`mf principles <a,b>`) and cite it in
   the reply.
5. Delegate to subagents. `mf mode roles resolve <role>` says which harness
   and model run each one, and `mf mode dispatch` runs a seat on another
   harness. Each subagent reads `worker.md` first.
6. Verify, reply in the house style, and finish with the `opening-a-pr`
   playbook.

The [mf-mode README](packages/mf-mode/README.md) explains it in full, with diagrams, and
[PLAYBOOKS](packages/mf-mode/PLAYBOOKS.md) indexes every playbook.

## CLI (`mf`)

| Command | Store | Verbs |
| --- | --- | --- |
| `mf setup` | repository setup | wizard, `--list`, `--plan`, `--apply` |
| `mf packages` | optional domain packages | `list`, `status`, `install`, `remove` |
| `mf version` | CLI build and `.agents/skills` sync manifest | `--check`, `--json`, `--dir` |
| `mf skills` | `.agents/skills` | `doctor`, `list`, `show`, `verify`, `create`, `modify`, `delete`, `sync` |
| `mf prompts` | `.agents/@montflow/prompts` | `doctor`, `list`, `inspect`, `execute`, `show`, `verify`, `render`, `create`, `modify`, `delete` |
| `mf profiles` | `.agents/@montflow/profiles` | `doctor`, `list`, `show`, `verify`, `create`, `modify`, `delete` |
| `mf references` | `.agents/@montflow/references` | `doctor`, `list`, `show`, `verify`, `add`, `update`, `sync`, `status`, `remove` |
| `mf principles` | `.agents/@montflow/principles`, `.agents/@montflow/principles/extensions` (repo-owned, committed) | `<a,b>`, `list`, `show`, `verify` |
| `mf playbooks` | `.agents/@montflow/playbooks`, `.agents/@montflow/playbooks/extensions` (repo-owned, committed) | `<a,b>`, `list`, `show`, `verify` |
| `mf mode` | `.agents/@montflow/mode/roles.json` (per user, git-ignored), `.agents/@montflow/mode/workspace.json` | `doctor`, `verify`, `roles` (`show`, `set`, `unset`, `verify`, `resolve`), `workspace` (`open`, `spawn`, `close`, `bootstrap`, `resolve`, `verify`), `issue` (`create`, `view`, `resolve`), `dispatch`, `report`, `pr` (`template`, `check`) |

Print top-level or domain usage with `mf --help` or `mf <domain> --help`
(checkout fallback: `bun run --cwd apps/cli cli <domain> --help`).

## Developing montflow

Read [AGENTS.md](AGENTS.md) first. The main commands:

```bash
bun install
bun run mf-gate:fast   # lint, format, typecheck, every mf check
bun run mf-gate        # the above plus tests and the TUI suite
bun run mf-check       # every store
bun run mf-doctor      # repair every payload package
```

Scope checks to what you touched. `AGENTS.md` lists the per-package forms.

## Acknowledgments

Inspired by:

- [pstack](https://github.com/cursor/plugins/tree/main/pstack) by Lauren Tan (poteto)
- [Effect](https://github.com/effect-ts/effect)
