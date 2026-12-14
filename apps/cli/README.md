![@montflow/cli: One command for every tool.](../../assets/banners/cli.svg)

# @montflow/cli

`@montflow/cli` is the `mf` command. It sets up Montflow in a Git repository,
installs the tools you pick, and runs every tool command from one entry
point. Each tool is one package.

## When to use it

- You want to add Montflow to a repository for the first time.
- You want to add a tool, or repair the stores after an update.
- You need the setup flag for one option, such as a Mode role or a reference pin.
- You want to know what `config.json` and `lock.json` hold, and what writes each one.
- You read `mf` output from a script and need the output contract.

## Get started

Run setup from the root of a Git repository. Setup adds `@montflow/cli` to the
`devDependencies` of the root `package.json`.

```bash
npx @montflow/cli setup
```

Preview a choice before you apply it. `--list` and `--plan` write nothing.

```text
$ mf setup --list
phase=state target=repository status=ok detail=…
phase=state target="package manager" status=detected detail=bun
phase=state target="agent instructions" status=present detail=AGENTS.md
…
phase=domain target=wiki status=installed detail="Verify existing root and package wikis without writing pages. wiki: present."
phase=domain target=traits status=installed detail="Install trait skills and the required coding pack. The Effect pack is optional. .agents/traits: present."

$ mf setup --plan --domains wiki
phase=apply target=packages status=planned detail="bun add -d @montflow/cli@1.0.0 --ignore-scripts"
phase=apply target=AGENTS.md status=planned detail="Add the Montflow CLI rule"
phase=verify target=wiki status=planned detail="mf wiki verify"
```

Run the same choices with `--apply` in place of `--plan` to install them.

## Reference

### Setup reference

`mf setup` with no flags in a terminal starts the wizard. Use `--list`,
`--plan`, and `--apply` for noninteractive setup, and `--check` to verify the
`AGENTS.md` rule.

#### Tools and options

Setup and `mf packages` call a tool a domain, so `--domains` takes the tool
names in the first column.

| Tool                                                   | Setup and verification                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`skills`](../../packages/mf-skills/README.md)         | Install and verify packaged skills in `.agents/skills/`. Use `--skills-source <checkout>` to sync standalone skills from a local Montflow checkout. Use `--claude-skills` to link Claude Code to the store.                                                                                                                                                                                                           |
| `prompts`, `profiles`                                  | Install and verify the selected package's shipped artifacts and store.                                                                                                                                                                                                                                                                                                                                                |
| [`mode`](../../packages/mf-mode/README.md)             | Install Mode's skills, profiles, principles, and playbooks. Includes `skills`, `profiles`, `principles`, and `playbooks`. Use `--role feature=codex:gpt-5.5` to set a role, harness, and model. Use `--workspace herdr-app\|herdr-tui` and `--issue github\|linear` to set providers. Install the corresponding harness and provider binaries separately. Setup verifies the roles and merged provider configuration. |
| [`traits`](../../packages/mf-traits/README.md)         | Install trait authoring skills, the coding pack, and optionally the Effect pack. Keep repository preferences in `.agents/traits/*.md`.                                                                                                                                                                                                                                                                                |
| `principles`, `playbooks`                              | Include Mode, which ships both stores. Verify their contents and playbook dependencies, including extension artifacts.                                                                                                                                                                                                                                                                                                |
| [`references`](../../packages/mf-references/README.md) | Include `skills`, initialize the store, and add its clone ignore rule. Use `--reference <https-url> --reference-purpose <sentence>` to register and materialize a clone. Set `--reference-ref <ref>` to pin a commit, tag, or branch. A new entry defaults to the cloned HEAD. Use `--sync-references` to repair and verify all local clones.                                                                         |
| [`worktree`](../../packages/mf-worktree/README.md)     | Add worktree hydration to `package.json` postinstall and verify the hook and worktree config. Use `--worktree-copy <glob>` for git-ignored local files and `--worktree-bootstrap '<JSON argv array>'` for commands run by hydration.                                                                                                                                                                                  |
| [`wiki`](../../packages/mf-wiki/README.md)             | Verify the root and package wikis. This tool does not generate pages.                                                                                                                                                                                                                                                                                                                                                 |

The [`prompts`](../../packages/mf-prompts/README.md),
[`profiles`](../../packages/mf-profiles/README.md),
[`principles`](../../packages/mf-principles/README.md), and
[`playbooks`](../../packages/mf-playbooks/README.md) READMEs describe those
tools.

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

#### Setup flags

`mf setup --help` prints this list.

| Flag                            | What it does                                                                                               |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `--domains <list>`              | Comma-separated domains, or `all`. Required for noninteractive setup.                                      |
| `--pm <bun\|npm>`               | Package manager. Defaults to auto-detection.                                                               |
| `--claude-skills`               | Link `.claude/skills` to `.agents/skills`. Requires `skills`.                                              |
| `--skills-source <checkout>`    | Also sync standalone skills from a local Montflow checkout.                                                |
| `--skills-include <list>`       | Standalone skills to install: names, globs, or `group:<name>`. Writes `skills.include` in `config.json`.   |
| `--skills-exclude <list>`       | Standalone skills to leave out: names, globs, or `group:<name>`. Writes `skills.exclude` in `config.json`. |
| `--traits-packs <effect\|none>` | Optional trait packs to install. The coding pack is always installed.                                      |
| `--role <spec>`                 | Set a Mode role: `role=harness:model[:effort]`. Separate panel seats with `\|` and fallbacks with commas.  |
| `--workspace <provider>`        | Mode workspace provider: `herdr-app` (`hc`) or `herdr-tui` (`herdr`).                                      |
| `--issue <provider>`            | Mode issue provider: `github` (`gh`) or `linear` (`linear`).                                               |
| `--reference <https-url>`       | HTTPS repository URL to register and materialize.                                                          |
| `--reference-ref <ref>`         | Commit, tag, or branch to pin. Defaults to the current HEAD for a new entry.                               |
| `--reference-purpose <text>`    | Required with `--reference`. One sentence ending in a period.                                              |
| `--sync-references`             | Materialize or repair every registered reference clone.                                                    |
| `--worktree-copy <glob>`        | Git-ignored repo-relative path or glob to copy into worktrees. Writes `worktree.copy`.                     |
| `--worktree-bootstrap <argv>`   | Bootstrap command as a JSON argv array, such as `["bun","install"]`. Writes `worktree.setup`.              |
| `--dir <path>`                  | Target repository root. Defaults to the current Git repository.                                            |
| `--list`                        | Discover available domains and repository state without writing.                                           |
| `--plan`                        | Preview explicit choices without writing.                                                                  |
| `--apply`                       | Apply and verify explicit choices without prompting.                                                       |
| `--check`                       | Verify the Montflow CLI rule in `AGENTS.md` without writing. Exits 1 when it is missing or stale.          |

Setup also takes the global output flags `--human`, `--verbose`, `--json`,
`--fields`, and `--count`.

### Configuration and lock files

Setup and the CLI keep two files under `.agents/@montflow/`. Commit both.

| File          | Written by                               | Holds                                                                                                                                            |
| ------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `config.json` | You, `mf setup`, and `mf … set` commands | One key for each tool: `skills` (`include`, `exclude`, `eject`), `traits` (`pack`), `mode` (`roles`, `workspace`), `worktree` (`copy`, `setup`). |
| `lock.json`   | `doctor` and `mf skills sync` only       | The version that wrote the installed artifacts, and the owner and hash of each one.                                                              |

`config.json` never repeats what `package.json` says. The Montflow version and
the installed tool packages come from `package.json` and its lockfile. Its
`$schema` points into `node_modules/@montflow/cli`, so editor completion
matches the installed version. An unknown key is an error. A key for a tool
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

### Update

Run `mf update` in the repository root to move every `@montflow/*` package to
the latest release:

```sh
mf update
```

`mf update` sets each `@montflow/*` version in the root `package.json` to the
new release. Each one keeps its section and its range prefix. Then it runs one
install with the repository's package manager and runs `mf <domain> doctor`
with the newly installed `mf` for each tool that ships artifacts. It prints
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

A release can drop an artifact that an earlier release installed. If you did
not edit your copy, `doctor` deletes it. If you edited it, `doctor` keeps it
and prints a warning that names the release. To stop the warning, move the
copy to an artifact of your own or delete it.

### How it works

Every store lives under `.agents/` in your repository. Skills sit in
`.agents/skills/<name>/SKILL.md`. Every other store sits in
`.agents/@montflow/<tool>/`. Each package declares what it ships in
`artifacts.json`, and its `doctor` installs that payload. `doctor --check`
reports drift without writing. `verify` checks the shape of every file.

#### Standalone and CLI-owned artifacts

Every artifact is one of two kinds:

- **Standalone** skills live in montflow's `.agents/skills/` and work without
  any CLI (`i-have-adhd`, `executing-skills`, `grilling`, …).
  `mf skills sync` copies these.
- **CLI-owned** artifacts live in the package that needs them, under
  `packages/mf-<cli>/{skills,profiles,prompts,principles,playbooks}`, and are
  named after it (`mf-skills-create`, `mf-profiles-bookkeeper`,
  `mf-mode-arena`). Only that CLI's `doctor` installs them, so a repository
  gets them only when it installs that utility.

### Commands

| Command         | Store                                                                                             | Verbs                                                                                                                                                                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `mf setup`      | repository setup                                                                                  | wizard, `--list`, `--plan`, `--apply`                                                                                                                                                                                                        |
| `mf packages`   | optional tool packages                                                                            | `list`, `status`, `install`, `remove`                                                                                                                                                                                                        |
| `mf update`     | installed `@montflow/*` packages and their artifacts                                              | `--to`, `--check`, `--global`                                                                                                                                                                                                                |
| `mf version`    | CLI build and `.agents/skills` sync manifest                                                      | `--check`, `--json`, `--dir`                                                                                                                                                                                                                 |
| `mf skills`     | `.agents/skills`                                                                                  | `doctor`, `list`, `show`, `verify`, `create`, `modify`, `delete`, `sync`                                                                                                                                                                     |
| `mf prompts`    | `.agents/@montflow/prompts`                                                                       | `doctor`, `list`, `inspect`, `execute`, `show`, `verify`, `render`, `create`, `modify`, `delete`                                                                                                                                             |
| `mf profiles`   | `.agents/@montflow/profiles`                                                                      | `doctor`, `list`, `show`, `verify`, `create`, `modify`, `delete`                                                                                                                                                                             |
| `mf references` | `.agents/@montflow/references`                                                                    | `doctor`, `list`, `show`, `verify`, `add`, `update`, `sync`, `status`, `remove`                                                                                                                                                              |
| `mf traits`     | `.agents/traits` (repo-owned, committed)                                                          | `list`, `show`, `verify`, `create`, `modify`, `doctor`                                                                                                                                                                                       |
| `mf principles` | `.agents/@montflow/principles`, `.agents/@montflow/principles/extensions` (repo-owned, committed) | `<a,b>`, `list`, `show`, `verify`, `create`, `modify`                                                                                                                                                                                        |
| `mf playbooks`  | `.agents/@montflow/playbooks`, `.agents/@montflow/playbooks/extensions` (repo-owned, committed)   | `<a,b>`, `list`, `show`, `verify`, `create`, `modify`                                                                                                                                                                                        |
| `mf mode`       | `.agents/@montflow/config.json` (`mode.roles`, `mode.workspace`)                                  | `doctor`, `verify`, `roles` (`show`, `set`, `unset`, `verify`, `resolve`), `workspace` (`open`, `spawn`, `close`, `bootstrap`, `resolve`, `verify`), `issue` (`create`, `view`, `resolve`), `dispatch`, `report`, `pr` (`template`, `check`) |
| `mf worktree`   | root `package.json` postinstall and the `worktree` key of `config.json`                           | `snatch`, `verify`, `doctor`                                                                                                                                                                                                                 |
| `mf wiki`       | `wiki/` and `packages/*/wiki/`                                                                    | `verify`                                                                                                                                                                                                                                     |

Print top-level or tool usage with `mf --help` or `mf <tool> --help`.
From the Montflow repository root, run `bun run --cwd apps/cli cli <tool> --help`.
[CLI.md](CLI.md) lists every flag and output field of the core commands, and
each tool README links its own generated command reference.

Tool commands load on demand. A tool command needs its package installed.
`mf packages install <domain>` adds one, and `mf packages remove <domain>`
drops it. Add `--no-update-check` to skip the background update check.

### Output contract

Every `mf` command prints `key=value` records by default and takes `--human`,
`--verbose`, `--json`, `--fields`, and `--count`. The
[output contract](CONTRACT.md) defines the records, errors, and exit codes.
