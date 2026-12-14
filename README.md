![montflow: Playbooks for coding agents, checked by machines.](assets/banner.svg)

[![Verify](https://github.com/montflow/montflow/actions/workflows/verify.yml/badge.svg)](https://github.com/montflow/montflow/actions/workflows/verify.yml)
[![Release](https://github.com/montflow/montflow/actions/workflows/release.yml/badge.svg)](https://github.com/montflow/montflow/actions/workflows/release.yml)

![Works with Claude Code, Codex, Antigravity, and OpenCode](assets/harnesses.svg)

<a id="installation"></a>

## Quick start

Run setup from the root of a Git repository. You need Node.js 22 or newer with
npm, or Bun. Setup adds the CLI and the tools you pick to the repository.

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

### Ask your agent about Montflow

Paste this prompt into your coding agent for a short explanation of what
Montflow does and when it is worth using.

```text
Read the Montflow README at https://github.com/montflow/montflow and the
package READMEs it links that you need. Then explain Montflow to me in under
200 words. Use plain words and no marketing language. Cover these points:

1. The problem that Montflow solves.
2. How a task runs, from /mf-mode to an open pull request.
3. The advantages: the stores live in my repository, machines check every
   file, it works with Claude Code, Codex, Antigravity, and OpenCode, and
   each subagent role can run on its own model.
4. When Montflow is not worth setting up.
```

### Manual

1. Start the setup wizard with one of these commands.

   ```bash
   npx @montflow/cli setup
   bunx @montflow/cli setup
   mf setup                  # if mf is already on PATH
   ```

   The wizard shows the available tools and your existing configuration.
   Choose the tools and any optional wiring, then review the plan before you
   apply it. For noninteractive setup and every flag, read the
   [setup reference](apps/cli/README.md#setup-reference).

2. Check that the tool packages are installed. Run `npm exec -- mf`, or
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

3. Start a task in your coding agent. This step needs the `mode` tool.

   ```text
   /mf-mode fix the flaky retry test in packages/api and open a PR
   ```

   The agent restates the goal, picks a playbook, and follows its steps. The
   [`mf-mode` README](packages/mf-mode/README.md) shows how a task runs and how
   to pick the coding agent and model for each kind of subagent.

### Update or repair

Update `@montflow/cli` and the selected `@montflow/*` dependencies with the
repository's package manager. Rerun setup with the same choices to repair and
verify the stores, or select more tools to add them. Setup preserves
user-owned artifacts and repairs files owned by the installed packages.

## Tools

Each tool is one package. Pick tools in the setup wizard, or add one later
with `mf setup --domains <name>`. The setup flag calls a tool a domain.

<p>
<a href="packages/mf-mode/README.md"><img src="packages/mf-mode/assets/banner-sm.svg" alt="@montflow/mode: Run coding agents through playbooks, principles, and delegated roles." width="49%"></a>
<a href="packages/mf-skills/README.md"><img src="packages/mf-skills/assets/banner-sm.svg" alt="@montflow/skills: Install, verify, and sync the skills your agents load." width="49%"></a>
<a href="packages/mf-prompts/README.md"><img src="packages/mf-prompts/assets/banner-sm.svg" alt="@montflow/prompts: Store prompt templates and run them on any model." width="49%"></a>
<a href="packages/mf-profiles/README.md"><img src="packages/mf-profiles/assets/banner-sm.svg" alt="@montflow/profiles: Keep agent roles as versioned profiles." width="49%"></a>
<a href="packages/mf-references/README.md"><img src="packages/mf-references/assets/banner-sm.svg" alt="@montflow/references: Pin third-party source code for your agents to read." width="49%"></a>
<a href="packages/mf-traits/README.md"><img src="packages/mf-traits/assets/banner-sm.svg" alt="@montflow/traits: Write down repository preferences agents can apply." width="49%"></a>
<a href="packages/mf-principles/README.md"><img src="packages/mf-principles/assets/banner-sm.svg" alt="@montflow/principles: The engineering principles agents read and cite." width="49%"></a>
<a href="packages/mf-playbooks/README.md"><img src="packages/mf-playbooks/assets/banner-sm.svg" alt="@montflow/playbooks: Step-by-step procedures agents follow for each kind of task." width="49%"></a>
<a href="packages/mf-worktree/README.md"><img src="packages/mf-worktree/assets/banner-sm.svg" alt="@montflow/worktree: Hydrate new git worktrees with local config and setup." width="49%"></a>
<a href="packages/mf-wiki/README.md"><img src="packages/mf-wiki/assets/banner-sm.svg" alt="@montflow/wiki: Check wiki pages for broken links and missing indexes." width="49%"></a>
</p>

The [`@montflow/cli` README](apps/cli/README.md) lists every setup flag, the
config and lock files, how the stores work, and the full `mf` command table.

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

Read [AGENTS.md](AGENTS.md) first.

The repository ships a Nix flake dev shell in `flake.nix`. It provides Bun,
Node.js 22, git, curl, wget, and an `mf` command that runs the CLI from this
checkout with Bun. Enter the shell with `nix develop`. With direnv, run
`direnv allow` once. `.envrc` holds `use flake`, so direnv then loads the shell
when you `cd` into the repository. It also sources an optional `.envrc.local`.

The shell sets `MONTFLOW_CHECKOUT` to the repository root and puts `mf` and
`node_modules/.bin` on `PATH`. An interactive shell prints the Bun and Node.js
versions, then starts your login shell again. In a new worktree that has an
`.envrc`, the root `postinstall` runs `mf worktree snatch`, which runs
`direnv allow`.

Without Nix, install Bun 1.3.13 and Node.js 22, and run `bun run mf <args>` in
place of `mf`.

The main commands:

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
- [Traits](https://traits.sh/) by Harry Solovay and the Crosshatch Traits
  contributors. The traits package independently implements the core fields
  of the [upstream format](https://github.com/crosshatch/traits/blob/eb1dd94b30d6c0d996e728a9ba212a03eb78693b/traits/Trait.ts).
  The upstream project uses the [Apache-2.0 license](https://github.com/crosshatch/traits/blob/main/LICENSE).
  Read [Format and attribution](packages/mf-traits/README.md#format-and-attribution).
