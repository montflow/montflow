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

### Domains and options

| Domain | Setup and verification |
| --- | --- |
| `skills` | Install and verify packaged skills in `.agents/skills/`. Use `--skills-source <checkout>` to sync standalone skills from a local Montflow checkout. Use `--claude-skills` to link Claude Code to the store. |
| `prompts`, `profiles` | Install and verify the selected package's shipped artifacts and store. |
| `mode` | Install Mode's skills, profiles, principles, and playbooks. Includes `skills`, `profiles`, `principles`, and `playbooks`. Use `--role feature=codex:gpt-5.5` to set a role, harness, and model. Use `--workspace herdr-app\|herdr-tui` and `--issue github\|linear` to set providers. Install the corresponding harness and provider binaries separately. Setup verifies the roles and merged provider configuration. |
| [`traits`](packages/mf-traits/README.md) | Install trait authoring skills, the coding pack, and optionally the Effect pack. Keep repository preferences in `.agents/traits/*.md`. |
| `principles`, `playbooks` | Include Mode, which ships both stores. Verify their contents and playbook dependencies, including extension artifacts. |
| `references` | Include `skills`, initialize the store, and add its clone ignore rule. Use `--reference <https-url> --reference-purpose <sentence>` to register and materialize a clone. Set `--reference-ref <ref>` to pin a commit, tag, or branch. A new entry defaults to the cloned HEAD. Use `--sync-references` to repair and verify all local clones. |
| `worktree` | Add worktree hydration to `package.json` postinstall and verify the hook and worktree config. Use `--worktree-copy <glob>` for git-ignored local files and `--worktree-bootstrap '<JSON argv array>'` for commands run by hydration. |
| `wiki` | Verify the root and package wikis. This domain does not generate pages. |

Setup writes a one-line CLI-first rule to `AGENTS.md` and updates an outdated
rule in place. The rule uses `mf` when `flake.nix` defines that command, and
otherwise `bun run mf` or `npm exec -- mf`. Run
`mf setup --check` to report a missing or stale rule without writing. Use
`--pm npm` or `--pm bun` to override package manager detection. Setup installs
packages without running lifecycle scripts. The worktree hook runs on future
installs that enable those scripts.

Use `--skills-include` and `--skills-exclude` to choose the standalone skills
that `--skills-source` syncs. Each takes a comma-separated list of skill names,
globs such as `mf-typescript-*`, and `group:<name>` selectors that match the
`groups:` frontmatter of a skill. For example, `--skills-exclude group:effect`
leaves out every Effect skill. Setup writes the selection to the `skills` key
of `config.json`. A later run without these flags keeps that key.

Setup adds `@montflow/cli` to the `devDependencies` of the root `package.json`
when no dependency names it. The repository then runs the `mf` version that it
pins. A global `mf` started inside the repository runs the local
`node_modules/@montflow/cli` instead, except for `mf update`. If the
repository has a `flake.nix` without an `mf` command, setup prints a warning
with a snippet to paste.

### Configuration and lock files

Setup and the CLI keep two files under `.agents/@montflow/`. Commit both.

| File | Written by | Holds |
| --- | --- | --- |
| `config.json` | You, `mf setup`, and `mf … set` commands | One key for each domain: `skills` (`include`, `exclude`, `eject`), `traits` (`pack`), `mode` (`roles`, `workspace`), `worktree` (`copy`, `setup`). |
| `lock.json` | `doctor` and `mf skills sync` only | The version that wrote the installed artifacts, and the owner and hash of each one. |

`config.json` never repeats what `package.json` says. The Montflow version and
the installed domain packages come from `package.json` and its lockfile. Its
`$schema` points into `node_modules/@montflow/cli`, so editor completion
matches the installed version. An unknown key is an error. A key for a domain
package that is not installed is a warning that names the install command.

`doctor` reports one state for each installed artifact:

- `managed`: the artifact matches its hash in the lock.
- `edited`: the artifact differs from the lock. Repair overwrites it, unless
  its name is in `skills.eject`.
- `orphan`: the lock or a package's `retired` list names the artifact, but no
  installed package ships it. Repair deletes it if it is unedited. `doctor`
  keeps an edited copy and prints a warning.
- `user`: neither the lock nor an installed package lists the artifact.
  `doctor` never touches it.

Your personal workspace provider settings stay in
`~/.config/montflow/workspace.json`.

### Update or repair

Run `mf update` in the repository root to move every `@montflow/*` package to
the latest release:

```sh
mf update
```

`mf update` sets each `@montflow/*` version in the root `package.json` to the
new release. Each one keeps its section and its range prefix. Then it runs one
install with the repository's package manager and runs `mf <domain> doctor`
with the newly installed `mf` for each domain that ships artifacts. It prints
one record for each package, one for each artifact that doctor added, updated,
removed, or kept, and a summary. A second run changes nothing.

- Use `--to <version>` to pick a release. The default is the latest
  `@montflow/cli` on npm.
- Use `--check` to print the plan. It writes nothing, installs nothing, and
  runs no doctor.
- Use `--global` to update a global install.

`mf update` never rewrites a `workspace:`, `file:`, or `link:` spec, or a
package that releases on its own version, such as `@montflow/core`. If the
install fails, it restores `package.json` and exits 1. A repository that pins
`@montflow/cli` 1.0.0 or earlier has no `mf update`. Run
`npx @montflow/cli@latest update` once.

Rerun setup with the same choices to repair and verify the stores, or select
more domains to add them. Setup preserves user-owned artifacts and repairs
files owned by the installed packages.

A release can drop an artifact that an earlier release installed. If you did
not edit your copy, `doctor` deletes it. If you edited it, `doctor` keeps it
and prints a warning that names the release. To stop the warning, move the
copy to an artifact of your own or delete it.

## Upgrading to 1.0

Montflow 1.0 moves every repository setting into
`.agents/@montflow/config.json` and records installed artifacts in
`.agents/@montflow/lock.json`. Montflow 1.0 stops with an error that links
here while an old configuration file exists. There is no migration command.
Do these steps in a repository that runs Montflow 0.x, then run setup.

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
`artifacts.json`, and its `doctor` installs that payload. `doctor --check`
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
| `mf update` | installed `@montflow/*` packages and their artifacts | `--to`, `--check`, `--global` |
| `mf version` | CLI build and `.agents/skills` sync manifest | `--check`, `--json`, `--dir` |
| `mf skills` | `.agents/skills` | `doctor`, `list`, `show`, `verify`, `create`, `modify`, `delete`, `sync` |
| `mf prompts` | `.agents/@montflow/prompts` | `doctor`, `list`, `inspect`, `execute`, `show`, `verify`, `render`, `create`, `modify`, `delete` |
| `mf profiles` | `.agents/@montflow/profiles` | `doctor`, `list`, `show`, `verify`, `create`, `modify`, `delete` |
| `mf references` | `.agents/@montflow/references` | `doctor`, `list`, `show`, `verify`, `add`, `update`, `sync`, `status`, `remove` |
| `mf traits` | `.agents/traits` (repo-owned, committed) | `list`, `show`, `verify`, `create`, `modify`, `doctor` |
| `mf principles` | `.agents/@montflow/principles`, `.agents/@montflow/principles/extensions` (repo-owned, committed) | `<a,b>`, `list`, `show`, `verify` |
| `mf playbooks` | `.agents/@montflow/playbooks`, `.agents/@montflow/playbooks/extensions` (repo-owned, committed) | `<a,b>`, `list`, `show`, `verify` |
| `mf mode` | `.agents/@montflow/config.json` (`mode.roles`, `mode.workspace`) | `doctor`, `verify`, `roles` (`show`, `set`, `unset`, `verify`, `resolve`), `workspace` (`open`, `spawn`, `close`, `bootstrap`, `resolve`, `verify`), `issue` (`create`, `view`, `resolve`), `dispatch`, `report`, `pr` (`template`, `check`) |

Print top-level or domain usage with `mf --help` or `mf <domain> --help`.
[apps/cli/CLI.md](apps/cli/CLI.md) lists every flag and output field of the core
commands, and each `packages/mf-<domain>/CLI.md` does the same for its domain.
From the Montflow repository root, run `bun run --cwd apps/cli cli <domain> --help`.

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
