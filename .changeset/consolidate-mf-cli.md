---
"@montflow/cli": minor
---

Install `@montflow/cli` to get the unified `mf` command. Use `mf packages install <domain>` to install the domains you need.

**Breaking:** The fixed-group domain packages no longer install standalone `mf-*` executables. Update scripts and hooks to use `mf <domain> <command>`, for example `mf skills verify` in place of `mf-skills verify`. For a checkout, use `bun run --cwd apps/cli cli <domain> <command>`. The private `model-fallback` domain remains available from a Montflow checkout.

The output contract and the artifact payload library now live in the CLI package, so the separate private `@montflow/cli` library is gone. The `mf` binary is unchanged.
