---
"@montflow/cli": minor
---

Install `@montflow/cli` to get the unified `mf` command. Use `mf packages install <domain>` to install the domains you need.

**Breaking:** The fixed-group domain packages no longer install standalone `mf-*` executables. Update scripts and hooks to use `mf <domain> <command>`, for example `mf skills verify` in place of `mf-skills verify`. For a checkout, use `bun run --cwd apps/cli cli <domain> <command>`. The private `model-fallback` domain remains available from a Montflow checkout.

The output contract and the artifact payload library now live in this package, so the separate private `@montflow/cli` library is gone. The `mf` binary is unchanged.

- Tree payloads may hold nested folders (a skill's `references/` and `scripts/`): files are keyed by `/`-separated paths, embedded, compared and installed with their directories
- Manifest-driven payload support shared by every `mf-*` CLI: `PayloadManifest`, `loadManifest`, `namesOf`, `nameAt`, `entriesOf`, `expectedTarget`, and the five kinds `skill`, `profile`, `prompt`, `tier`, and `rigor`; `tier` is kept only so an older manifest still decodes and reads, and no package ships a tier payload
- One compare/install engine (`runPayloadDoctor`) with report-only and repair modes, atomic writes, symlinked-tree blocking, and a coded fix for a payload that cannot be repaired; `PayloadDoctorResult` now carries `rigors` beside `skills`, `profiles`, `prompts`, and the legacy `tiers`
- One embedded-payload generator (`generateEmbeddedPayload`) replacing the per-package copies, so a compiled binary keeps a working `doctor`
- Doctor statuses are one vocabulary: `ok`/`missing`/`stale`/`mismatched`/`blocked` in check mode and `present`/`installed`/`repaired`/`blocked` in repair mode
- Check mode performs no write and no directory creation; repair mode installs or rewrites a manifest-owned artifact and never deletes an unlisted file
