# montflow

Skills, stores and CLIs for agentic development, checked by machines.

## Setup

Install the unified `mf` CLI (`@montflow/cli`) via Bun or npm (recommended —
see [guides/installation.md](guides/installation.md)):

```bash
bun add -g @montflow/cli
mf packages install skills mode
```

Or install project-locally from a git-ignored checkout at
`.agents/@montflow/references/montflow/source` with stores under `.agents/` that
you commit:

### Prerequisites

- `git`
- `bun` 1.3.13, the version montflow pins
- Optional: Nix with flakes, for a dev shell that provides both. See
  [guides/flake.md](guides/flake.md).

### Setup prompt

Paste this into your coding agent (Claude Code, Codex, OpenCode, Pi, Cursor)
from the root of the repository you want to set up:

````text
Set up montflow in this repository. Run every command from the repository
root. Stop at the first failure and show me its output; never work around it.

1. Check that `git` and `bun` are installed and that this is a git
   repository.
2. If `.agents/@montflow/references/montflow/source` does not exist, clone montflow there:
   git clone https://github.com/montflow/montflow.git .agents/@montflow/references/montflow/source
3. Install its dependencies without its git hooks:
   bun install --cwd .agents/@montflow/references/montflow/source --ignore-scripts
4. Run the setup script. It registers the checkout (pinned at its commit),
   git-ignores the clone, then installs and verifies every montflow
   utility:
   bun run .agents/@montflow/references/montflow/source/scripts/setup.ts
   To install only some utilities, add --only with a comma-separated list
   from: skills, mode, profiles, prompts, references, model-fallback. Without --only, install all of them.
5. Read the summary line. It must say failed=0.
6. Add this section to AGENTS.md (create the file if it has none):

   ## montflow
   - CLI: `mf <domain> <verb> --dir "$PWD"` (checkout fallback when `mf` is not on PATH: `bun run --cwd .agents/@montflow/references/montflow/source/apps/cli cli <domain> <verb> --dir "$PWD"`). Domains: `skills`, `mode`, `profiles`, `prompts`, `references`, `principles`, `playbooks`, `model-fallback`.
   - Start rigorous work with `/mf-mode <task>`. Before spawning any subagent, run `mf mode roles resolve <role>` and follow each seat's `next=`.
   - Re-run or repair the install with the `mf-setup` skill.

7. Show me `git status`, then commit `.gitignore`, `AGENTS.md`,
   `.claude/skills` and the new `.agents/` files in one commit:
   "chore: set up montflow". Never commit the gitignored source clone.
8. Tell me I can choose a harness and model per role with
   `mf mode roles set` (see .agents/@montflow/references/montflow/source/packages/mf-mode/README.md),
   or leave every role on its default.
````

After setup, the `mf-setup` skill re-runs the same script to add a utility,
repair the stores after an update (`--check` reports without writing), or set
up a fresh clone of your repository.

### What the script does

```mermaid
flowchart TD
    clone[".agents/@montflow/references/montflow/source<br/>(git-ignored clone)"] --> setup["scripts/setup.ts [--only …] [--check]"]
    setup --> reg["mf references add montflow<br/>adopts the clone, pinned at HEAD<br/>mf references doctor: .gitignore"]
    reg --> sync["mf skills sync<br/>standalone skills → .agents/skills"]
    sync --> doctors["each utility's doctor<br/>mode, profiles, prompts,<br/>references, model-fallback"]
    doctors --> link[".claude/skills → ../.agents/skills<br/>(one symlink, whatever --only picks)"]
    link --> verify["each utility's verify"]
    verify --> summary(["summary … failed=0"])
```

| Utility | Installs | Into |
| --- | --- | --- |
| `skills` | montflow's standalone skills (`mf skills sync`), plus `mf-skills-create`, `mf-skills-modify`, `mf-skills-sync` | `.agents/skills/` |
| `mode` | the `mf-mode` and `mf-mode-*` skills, the `mf-mode-generic-worker` and `mf-mode-comment-sicko` profiles, 24 principles, 22 playbooks | `.agents/skills/`, `.agents/@montflow/profiles/`, `.agents/@montflow/principles/`, `.agents/@montflow/playbooks/` |
| `profiles` | six reviewer profiles (`mf-profiles-bookkeeper`, `mf-profiles-effect-reviewer`, …), `mf-profiles-create`, `mf-profiles-modify` | `.agents/@montflow/profiles/`, `.agents/skills/` |
| `prompts` | `mf-prompts-create`, `mf-prompts-execute` | `.agents/skills/` |
| `references` | `mf-references-add`, `mf-references-find` (montflow itself is always registered) | `.agents/skills/` |
| `model-fallback` | the `mf-model-fallback-setup` prompt (the plugin itself is OpenCode-only) | `.agents/@montflow/prompts/` |

The `.claude/skills` symlink lets Claude Code read every skill in
`.agents/skills`. Commit it: it is one link, not a copy, so new skills need no
upkeep.

**Windows:** Git checks the committed link out as a text file unless
`core.symlinks` is true, which needs Developer Mode or an admin shell. Enable
it with `git config core.symlinks true`, then replace the text file with the
link: `rm .claude/skills && git checkout -- .claude/skills`.

When `mf` is installed globally (`@montflow/cli`), run `mf <domain> <verb> --dir "$PWD"`.
From a project-local checkout without `mf` on your `PATH`, run
`bun run --cwd .agents/@montflow/references/montflow/source/apps/cli cli <domain> <verb> --dir "$PWD"`,
and wrap the ones you use in `package.json` scripts. To install or update montflow, see
[guides/installation.md](guides/installation.md) and [guides/updating.md](guides/updating.md).

### Standalone and CLI-owned artifacts

Every artifact is one of two kinds:

- **Standalone** skills live in montflow's `.agents/skills/` and work without
  any CLI (`i-have-adhd`, `executing-skills`, `grilling`, …).
  `mf skills sync` copies these.
- **CLI-owned** artifacts live in the package that needs them, under
  `packages/mf-<cli>/{skills,profiles,prompts,principles,playbooks}`, and are
  named after it (`mf-skills-create`, `mf-profiles-bookkeeper`,
  `mf-mode-arena`). Only that CLI's `doctor` installs them, so a repository
  gets them only when it installs that utility.

### Start a task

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
| `mf packages` | optional domain packages | `list`, `status`, `install`, `remove` |
| `mf version` | CLI build and `.agents/skills` sync manifest | `--check`, `--json`, `--dir` |
| `mf skills` | `.agents/skills` | `doctor`, `list`, `show`, `verify`, `create`, `modify`, `delete`, `sync`, `version` |
| `mf prompts` | `.agents/@montflow/prompts` | `doctor`, `list`, `inspect`, `execute`, `show`, `verify`, `render`, `create`, `modify`, `delete`, `version` |
| `mf profiles` | `.agents/@montflow/profiles` | `doctor`, `list`, `show`, `verify`, `create`, `modify`, `delete`, `version` |
| `mf references` | `.agents/@montflow/references` | `doctor`, `list`, `show`, `verify`, `add`, `update`, `sync`, `status`, `remove`, `version` |
| `mf principles` | `.agents/@montflow/principles`, `.agents/@montflow/principles/extensions` (repo-owned, committed) | `<a,b>`, `list`, `show`, `verify`, `version` |
| `mf playbooks` | `.agents/@montflow/playbooks`, `.agents/@montflow/playbooks/extensions` (repo-owned, committed) | `<a,b>`, `list`, `show`, `verify`, `version` |
| `mf mode` | `.agents/@montflow/mode/roles.json` (per user, git-ignored), `.agents/@montflow/mode/workspace.json` | `doctor`, `verify`, `roles` (`show`, `set`, `unset`, `verify`, `resolve`), `workspace` (`open`, `spawn`, `close`, `bootstrap`, `resolve`, `verify`), `issue` (`create`, `view`, `resolve`), `dispatch`, `report`, `pr` (`template`, `check`, `attach`), `version` |
| `mf model-fallback` | model fallback chains | `status`, `show`, `models`, `set`, `migrate`, `verify`, `doctor`, `remove` |

Print top-level or domain usage with `mf --help` or `mf <domain> --help`
(checkout fallback: `bun run --cwd apps/cli cli <domain> --help`).

## Developing montflow

Read [AGENTS.md](AGENTS.md) first. The main commands:

```bash
bun install
bun run mf-gate:fast   # lint, format, typecheck, every mf check
bun run mf-gate        # the above plus tests, the TUI suite and the smoke
bun run mf-check       # every store
bun run mf-doctor      # repair every payload package
```

Scope checks to what you touched. `AGENTS.md` lists the per-package forms.

## Acknowledgments

Inspired by:

- [pstack](https://github.com/cursor/plugins/tree/main/pstack) by Lauren Tan (poteto)
- [Effect](https://github.com/effect-ts/effect)
