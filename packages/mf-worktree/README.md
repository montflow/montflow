![@montflow/worktree: New worktrees, ready to work.](../../assets/banners/worktree.svg)

# @montflow/worktree

`mf worktree snatch` makes a new git worktree ready to use. It copies the
git-ignored files you list from the main worktree, runs your setup steps, and
marks the folder trusted for Claude Code, Codex, and Antigravity. The root `postinstall`
runs it, so an install in a new worktree does the work.

## When to use it

- You work in several git worktrees, and each new one is missing your `.env` files.
- Each new worktree needs the same setup commands before it works.
- Agents start in fresh worktrees and stop on a folder trust prompt.
- You want a check that the `postinstall` hook and the `worktree` config are in place.

## Get started

Install the tool, with the files to copy and one setup command. Setup
names tools with `--domains`:

```bash
mf setup --domains worktree --worktree-copy '.env' --worktree-bootstrap '["bun","install"]'
```

Check the wiring. Both commands are read-only here: `verify` never writes, and
`doctor --check` reports drift without writing:

```text
$ mf worktree verify --human
CHECK        STATUS  TARGET                         DETAIL
-----------  ------  -----------------------------  -----------------------
postinstall  ok      package.json                   runs mf worktree snatch
config       ok      .agents/@montflow/config.json  valid
2 rows

$ mf worktree doctor --check
check=postinstall status=ok target=package.json detail="runs mf worktree snatch"
check=config status=ok target=.agents/@montflow/config.json detail=valid
```

## Reference

Every command, flag, and output field is in the [command reference](CLI.md).

### Configuration

`mf worktree` reads the `worktree` key of `.agents/@montflow/config.json`:

```json
{
  "worktree": {
    "copy": [".env", ".env.*"],
    "setup": [["bun", "install"]]
  }
}
```

- `copy` lists git-ignored files or globs to copy from the main worktree. Each
  entry is a worktree-relative path. An empty, absolute, or `..` path is
  refused, and so is any path inside `.git`.
- `setup` lists commands as argv arrays. Each runs in the new worktree after
  the copy, and each must exit `0`.

`mf setup --worktree-copy <glob>` adds an entry to `copy`, and
`mf setup --worktree-bootstrap '<JSON argv array>'` adds one to `setup`.

### What snatch does

`mf worktree snatch` acts in this order, and prints one row per action:

1. Does nothing in the main worktree, or when it runs nested inside another
   snatch (`MF_WORKTREE_SNATCH_ACTIVE` is set).
2. Copies each `copy` entry from the main worktree. A glob never walks
   `node_modules`, `dist`, `build`, `output`, `coverage`, `.next`, `.turbo`,
   `.git`, or `.bare`. A glob that matches nothing prints `outcome=absent`.
3. Runs `direnv allow` when the worktree has an `.envrc`.
4. Runs each `setup` command. A failed step stops the run and prints the
   command to rerun.
5. Marks the worktree trusted in `~/.claude.json` for Claude Code,
   `~/.codex/config.toml` for Codex, and `~/.gemini/antigravity-cli/settings.json`
   for Antigravity. It skips each tool whose settings file is absent.

Each row has `step` (`skip`, `copy`, `setup`, or `trust`), `target`, `outcome`
(`copied`, `kept`, `absent`, `skipped`, `ran`, or `trusted`), and `detail`.

### The postinstall hook

`mf worktree doctor` appends `bun run mf worktree snatch` to the root
`package.json` `postinstall` and keeps every other script. With `--check`, it
reports drift without writing. With `--local-bin`, it appends
`mf worktree snatch` instead, for the `mf` binary the package manager puts on
the lifecycle script PATH.

`mf worktree verify` checks that the `postinstall` runs `mf worktree snatch`
and that the `worktree` key is valid. It prints one row per check: `check`
(`postinstall` or `config`), `status` (`ok`, `missing`, `invalid`, or
`fixed`), `target`, and `detail`. It exits non-zero on any missing or invalid
check.

Setup installs packages without running lifecycle scripts. The hook runs on
future installs that enable those scripts.

### Commands

```bash
mf worktree snatch [--dir <root>]
mf worktree verify [--dir <root>]
mf worktree doctor [--check] [--local-bin] [--dir <root>]
```

`--dir` is the repository root and defaults to the working directory. Every
command takes the global `--human`, `--verbose`, `--json`, `--fields`, and
`--count`. Output follows the
[output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md).
