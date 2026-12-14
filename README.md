![montflow: Skills, stores and CLIs for agentic development, checked by machines.](assets/banner.svg)

[![Verify](https://github.com/montflow/montflow/actions/workflows/verify.yml/badge.svg)](https://github.com/montflow/montflow/actions/workflows/verify.yml)
[![Release](https://github.com/montflow/montflow/actions/workflows/release.yml/badge.svg)](https://github.com/montflow/montflow/actions/workflows/release.yml)

# montflow

Montflow gives your coding agents the skills, playbooks, and rules they read,
and keeps each one in a store inside your repository. One command, `mf`, sets
the stores up, checks every file in them, and repairs what drifts. With the
`mode` domain, you start a task with `/mf-mode` and the agent works through a
playbook step by step.

## Quick start

1. Run setup from the root of a Git repository. You need Node.js 22 or newer
   with npm, or Bun. Pick the domains you want in the wizard.

   ```bash
   npx @montflow/cli setup
   ```

2. Check that the domain packages are installed. Run `npm exec -- mf`, or
   `bun run mf` with Bun, in place of `mf`.

   ```text
   $ mf packages status
   package-manager  bun
   scope            local
   installed        10/10

   skills          @montflow/skills          installed (1.0.0, local)
   prompts         @montflow/prompts         installed (1.0.0, local)
   …
   traits          @montflow/traits          installed (1.0.0, local)
   ```

3. Start a task in your coding agent. This step needs the `mode` domain.

   ```text
   /mf-mode fix the flaky retry test in packages/api and open a PR
   ```

   The agent restates the goal, picks a playbook, and follows its steps. The
   [`mf-mode` README](packages/mf-mode/README.md) shows how a task runs and how
   to pick the harness and model for each kind of subagent.

## Domains

Each domain is one package. Select it in setup, or add it later with
`mf setup --domains <name>`.

| Domain                                           | What it does for you                                                  |
| ------------------------------------------------ | --------------------------------------------------------------------- |
| [`mode`](packages/mf-mode/README.md)             | Run coding agents through playbooks, principles, and delegated roles. |
| [`skills`](packages/mf-skills/README.md)         | Install, verify, and sync the skills your agents load.                |
| [`prompts`](packages/mf-prompts/README.md)       | Store prompt templates and run them on any model.                     |
| [`profiles`](packages/mf-profiles/README.md)     | Keep agent roles as versioned profiles.                               |
| [`references`](packages/mf-references/README.md) | Pin third-party source code for your agents to read.                  |
| [`traits`](packages/mf-traits/README.md)         | Write down repository preferences agents can apply.                   |
| [`principles`](packages/mf-principles/README.md) | The engineering principles agents read and cite.                      |
| [`playbooks`](packages/mf-playbooks/README.md)   | Step-by-step procedures agents follow for each kind of task.          |
| [`worktree`](packages/mf-worktree/README.md)     | Hydrate new git worktrees with local config and setup.                |
| [`wiki`](packages/mf-wiki/README.md)             | Check wiki pages for broken links and missing indexes.                |

The [`@montflow/cli` README](apps/cli/README.md) lists every setup flag, the
config and lock files, how the stores work, and the full `mf` command table.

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
For noninteractive setup and every flag, read the
[setup reference](apps/cli/README.md#setup-reference).

### Agentic

Paste this prompt into your coding agent from the repository root.

```text
Set up Montflow in this Git repository. Use npx --yes @montflow/cli setup
or bunx @montflow/cli setup as the launcher for every step below.

0. Check whether Montflow 0.x is installed. It is if any of these exist:
   .agents/@montflow/mode/workspace.json, .agents/@montflow/mode/roles.json,
   .agents/@montflow/worktree.json, or an @montflow/cli dependency older
   than 1.0.0 in package.json. If it is, follow every step in
   https://github.com/montflow/montflow#upgrading-to-10 before you continue.
   If Montflow 1.0 or later is installed, keep .agents/@montflow/config.json
   and continue with step 1.
1. Run the launcher with --help and with --list --json. Use the results to
   identify available domains, prerequisites, and existing configuration.
2. Ask me which domains and optional settings I want. Preserve my existing
   configuration unless I request a change. Include the choice for the
   Claude Code skills link where relevant. If you sync standalone
   skills and .agents/@montflow/config.json has no "skills" key, list the
   skill groups that exist and ask me which groups to leave out. Pass my
   answer as --skills-exclude group:<name>,group:<name>.
3. Run --plan --domains <comma-separated domains> --json with the agreed
   flags. Show me the plan, including dependencies and changes to repo files.
   Report every warning record, such as a flake.nix without an mf command.
4. Apply the same choices with --apply in place of --plan, keeping --json.
   Use the returned records to report any failed steps and the verification
   results. Show git status after setup and leave the changes for review.
```

### Update or repair

Update `@montflow/cli` and the selected `@montflow/*` dependencies with the
repository's package manager. Rerun setup with the same choices to repair and
verify the stores, or select more domains to add them. Setup preserves
user-owned artifacts and repairs files owned by the installed packages.

## Upgrading to 1.0

Montflow 1.0 moves every repository setting into
`.agents/@montflow/config.json` and records installed artifacts in
`.agents/@montflow/lock.json`. Montflow 1.0 stops with an error that links
here while an old configuration file exists. There is no migration command.
Do these steps in a repository that runs Montflow 0.x, then run setup.

<details>
<summary>Upgrade steps for a repository on Montflow 0.x</summary>

1. If `.agents/@montflow/config.json` does not exist, create it with this
   content. If it exists, keep it and add the keys from the next steps.

   ```json
   {
   	"$schema": "../../node_modules/@montflow/cli/config.schema.json"
   }
   ```

2. If `.agents/@montflow/mode/workspace.json` exists, copy its contents
   into `config.json` as `mode.workspace`. Leave out its `version` field.
   Relative `extends` and `script` paths now resolve from
   `.agents/@montflow/`, not from `.agents/@montflow/mode/`. Update each one.
3. If `.agents/@montflow/mode/roles.json` exists, copy the value of its
   `roles` field into `config.json` as `mode.roles`.
4. If `.agents/@montflow/worktree.json` exists, copy its contents into
   `config.json` as `worktree`.
5. Delete the three old files. Delete
   `.agents/@montflow/mode/.gitignore` if it only ignores `roles.json`.
6. Delete the copies that Montflow installed. Each installed
   `node_modules/@montflow/<domain>/payload.json` lists them as `target`
   paths. Also delete the standalone skills that `mf skills sync` copied,
   unless you edited them. The first 1.0 `doctor` then builds `lock.json`
   from a clean store.
7. Keep your own skills in `.agents/skills/`. Keep the repository-owned
   `.agents/@montflow/playbooks/extensions/` and
   `.agents/@montflow/principles/extensions/` stores.
8. Update `@montflow/cli` and every `@montflow/*` dependency in the root
   `package.json` to `^1.0.0`, then install with the package manager of the
   repository.
9. Rerun setup with the same choices. Commit `config.json` and `lock.json`.

</details>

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
