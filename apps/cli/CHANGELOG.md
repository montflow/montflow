# Changelog

Releases: published to npm via changesets in the fixed @montflow/cli release group.

## Unreleased

### Added

- Tree payloads may hold nested folders (a skill's `references/` and `scripts/`): files are keyed by `/`-separated paths, embedded, compared and installed with their directories
- Manifest-driven payload support shared by every `mf-*` CLI: `PayloadManifest`, `loadManifest`, `namesOf`, `nameAt`, `entriesOf`, `expectedTarget`, and the five kinds `skill`, `profile`, `prompt`, `tier`, and `rigor`; `tier` is kept only so an older manifest still decodes and reads, and no package ships a tier payload
- One compare/install engine (`runPayloadDoctor`) with report-only and repair modes, atomic writes, symlinked-tree blocking, and a coded fix for a payload that cannot be repaired; `PayloadDoctorResult` now carries `rigors` beside `skills`, `profiles`, `prompts`, and the legacy `tiers`
- One embedded-payload generator (`generateEmbeddedPayload`) replacing the per-package copies, so a compiled binary keeps a working `doctor`

### Changed

- Doctor statuses are one vocabulary: `ok`/`missing`/`stale`/`mismatched`/`blocked` in check mode and `present`/`installed`/`repaired`/`blocked` in repair mode
- Check mode performs no write and no directory creation; repair mode installs or rewrites a manifest-owned artifact and never deletes an unlisted file

## 0.1.0

### Minor Changes

- Initial release of `@montflow/cli` (`mf`), consolidating all 8 Montflow domain CLIs (`skills`, `prompts`, `profiles`, `references`, `principles`, `playbooks`, `mode`, `model-fallback`) behind a single binary with runtime lazy-loaded domain packages and `mf packages` management.
