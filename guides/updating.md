# Updating

This guide is the single destination every stale notice names. It covers
reading the warning, checking on demand, updating the unified `mf` CLI
(`@montflow/cli`) or a git checkout, re-syncing an installed store, verifying
the result, and every opt-out.

## Reading the warning

When the CLI is behind upstream it prints one plain line on stderr:

```text
mf 0.1.0 is behind 0.2.0 in /path/to/montflow — update: guides/updating.md#mf
```

It names the installed version, the available version, the checkout, and the
section below. A `diverged` checkout gets the same line with
`has diverged from`. Stdout and the command's exit code are unchanged, and the
line appears at most once per checkout per 24 hours.

## mf

### Detach the retired OpenCode model-fallback plugin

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

### Update via npm or Bun (recommended)

Update the global `@montflow/cli` binary:

```bash
# Bun
bun update -g @montflow/cli

# npm
npm update -g @montflow/cli
```

Refresh optional domain packages as needed:

```bash
mf packages list
mf packages install skills mode
```

### Update a git checkout

For repo-internal or offline installs using a checkout at `$M`:

```bash
export M="${M:-$HOME/src/montflow}"
M="$(cd "$M" && pwd)"

git -C "$M" pull
(cd "$M" && bun install)
```

`bun install` is required after a pull so workspace dependencies stay linked
from the lockfile. When `mf` is not on your `PATH`, substitute
`bun run --cwd "$M/apps/cli" cli` for `mf` in any command below.

### Remove retired review skills

Older checkouts may still have untracked copies of the `mf-reviews-address`
and `mf-reviews-adversarial` skills. After you update, preview the cleanup.

```bash
git -C "$M" clean -nd -- \
  .agents/skills/mf-reviews-address .agents/skills/mf-reviews-adversarial
```

Back up any local edits you want to keep. If the preview lists only the copies
you want to delete, remove them.

```bash
git -C "$M" clean -fd -- \
  .agents/skills/mf-reviews-address .agents/skills/mf-reviews-adversarial
```

### Verify the update

Check on demand:

```bash
mf version --check
```

Exit codes: `0` for `current`, `unknown`, `ahead`, or `skipped`; `1` for
`behind` or `diverged`. Prove the update took effect:

```bash
mf version --json
```

Refresh shipped payloads and verify your roles after updating:

```bash
mf mode doctor
mf mode roles verify
mf skills sync --target "$PWD" --check
```

## Installed stores

A workspace installed with `mf skills sync` records what it received in
`.agents/skills/.montflow-sync.json`: source path, remote, commit, ref,
version, sync time, and a version plus content hash per skill.

Report the store from any checkout:

```bash
mf version --dir "$PWD"
```

A managed store prints `store <version> (<commit>)`; a store without a manifest
prints `store unmanaged`; a damaged manifest prints `store corrupt|unreadable|unsupported manifest`;
no store line means no store. A damaged manifest fails `sync` instead of being
treated as unmanaged.

Re-sync and inspect drift before writing:

```bash
mf skills sync --source "$M" --target "$PWD" --check
```

Each skill reports `current`, `stale`, `diverged`, or `unmanaged` (internal
skills report `skipped`). `--check` writes nothing and exits `1` for `stale`,
`diverged`, or an `unmanaged` store whose bytes differ; it exits `0` otherwise. A
corrupt or unsupported manifest is a non-zero error, not a blessing. An
`unmanaged` store keeps the older byte comparison.

Apply an update:

```bash
mf skills sync --source "$M" --target "$PWD"
```

A normal sync overwrites `stale` skills, prunes files the source deleted, and
refreshes the manifest. It refuses to overwrite a skill marked `diverged`
(someone edited it locally). Review the named files, then pass `--force` to
replace them:

```bash
mf skills sync --source "$M" --target "$PWD" --force
```

Prove the store is current:

```bash
mf skills sync --source "$M" --target "$PWD" --check
```

It is updated when every skill reports `current` and the exit code is `0`.

Checkout fallback when `mf` is not on `PATH`:

```bash
bun run --cwd "$M/apps/cli" cli skills sync --source "$M" --target "$PWD" --check
```

## Opting out

Set any one of these to skip the automatic check entirely:

- `MONTFLOW_NO_UPDATE_CHECK=1`
- `--no-update-check` on any command
- `CI=true`

There is no TTY detection: agents capture output, so the warning must still be
visible without a terminal. An explicit `mf version --check` is the only path
that turns staleness into a non-zero exit.

## Domain sections

All domain commands are now subcommands of `mf` (see `## mf` above). These
sections keep legacy anchors working.

## mf skills

```bash
mf version --check
mf version --json
mf skills doctor
```

Checkout fallback: `bun run --cwd "$M/apps/cli" cli skills doctor`.

## mf prompts

```bash
mf version --check
mf version --json
mf prompts doctor
```

Checkout fallback: `bun run --cwd "$M/apps/cli" cli prompts doctor`.

## mf profiles

```bash
mf version --check
mf version --json
mf profiles doctor
```

Checkout fallback: `bun run --cwd "$M/apps/cli" cli profiles doctor`.

## mf mode

```bash
mf version --check
mf version --json
mf mode doctor
mf mode roles verify
```

`mf mode` also ships the principle and playbook stores, which `mf mode doctor`
refreshes. The roles file is per user and never touched by an update. Run
`mf mode roles verify` after updating, since a new version may reject a model
the old one accepted.

Checkout fallback: `bun run --cwd "$M/apps/cli" cli mode doctor`.

## mf references

```bash
mf version --check
mf version --json
mf references doctor
```

Checkout fallback: `bun run --cwd "$M/apps/cli" cli references doctor`.

## mf principles

```bash
mf version --check
mf version --json
mf principles verify
```

Checkout fallback: `bun run --cwd "$M/apps/cli" cli principles verify`.

## mf playbooks

```bash
mf version --check
mf version --json
mf playbooks verify
```

Checkout fallback: `bun run --cwd "$M/apps/cli" cli playbooks verify`.
