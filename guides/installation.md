# Installation

Montflow ships a single unified CLI, `mf` (`@montflow/cli`), with optional
domain packages that load on demand. Install it globally via Bun or npm for
normal use, or use a project-local git checkout for repo-internal and offline
setups.

## Recommended: Bun or npm

Install `@montflow/cli` globally with either package manager. Keep Bun on your
`PATH` to run the `mf` executable.

```bash
# Bun
bun add -g @montflow/cli

# npm
npm install -g @montflow/cli
```

Or run one-off commands without a global install:

```bash
bunx @montflow/cli --help
# or
npx @montflow/cli --help
```

Use the scoped package name for one-off commands. npm's unscoped `mf` belongs
to a different package.

### Install domain packages

`mf` lazy-loads domain packages (`skills`, `prompts`, `profiles`, `references`,
`principles`, `playbooks`, `mode`). The `model-fallback` domain is available
in the Montflow checkout. Inspect what is installed and add the domains you need.

```bash
mf packages list
mf packages install skills mode
```

### Initialize a repository

From the root of your target repository, install the shipped artifacts for the
domains you use and verify the stores:

```bash
mf skills doctor
mf mode doctor
mf mode verify
```

To check `mf` version and store state at any time:

```bash
mf version
mf packages status
```

## Git checkout flow (repo-internal / offline)

When you want a self-contained, project-local checkout without global npm/Bun
installs (for example in offline environments or when pinning montflow to a
commit):

### Prerequisites

- `git`
- `bun` 1.3.13 (or Nix with flakes — see [guides/flake.md](flake.md))

### Clone and run setup

From the root of your repository:

```bash
git clone https://github.com/montflow/montflow.git .agents/@montflow/references/montflow/source
bun install --cwd .agents/@montflow/references/montflow/source --ignore-scripts
bun run .agents/@montflow/references/montflow/source/scripts/setup.ts
```

To install only selected utilities, pass `--only`:

```bash
bun run .agents/@montflow/references/montflow/source/scripts/setup.ts --only skills,mode,profiles
```

When `mf` is not on your `PATH`, invoke any domain command through the checkout:

```bash
bun run --cwd .agents/@montflow/references/montflow/source/apps/cli cli <domain> <args> --dir "$PWD"
```

## Updating

See [guides/updating.md](updating.md) for updating `@montflow/cli`, refreshing
domain packages, pulling a git checkout, and re-syncing installed stores.
