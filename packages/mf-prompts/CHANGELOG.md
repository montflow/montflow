# Changelog

## 0.4.0

### Patch Changes

- Updated dependencies [[`8d3fe85`](https://github.com/montflow/montflow/commit/8d3fe8522b2cb4b0a313405ae68e98f159e9973a)]:
  - @montflow/cli@0.4.0

## 0.3.0

### Patch Changes

- Updated dependencies [[`6e0f9ad`](https://github.com/montflow/montflow/commit/6e0f9ada284aefc1d4bb123dadaab9fc53a7b1b3), [`41a6d6e`](https://github.com/montflow/montflow/commit/41a6d6ee96cfab5f19b32f02684d96e740dc3979)]:
  - @montflow/cli@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [[`3fb7f51`](https://github.com/montflow/montflow/commit/3fb7f51e3e36afcf5c06288314c07d6ec065e839), [`84dc8f2`](https://github.com/montflow/montflow/commit/84dc8f2230d74cbb4fdbbcb319fc5fc6d95b34db)]:
  - @montflow/cli@0.2.0

## 0.1.0

## 0.0.2

### Patch Changes

- [#8](https://github.com/montflow/montflow/pull/8) [`f499e05`](https://github.com/montflow/montflow/commit/f499e05787abf1154d411836d68073c258ff8a49) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - First tracked release of the five `mf-*` CLIs. They are versioned and tagged
  together in one fixed group and are still never published to npm; the version
  exists so `mf-<cli> version` and the update check have something to compare.

Releases: published to npm via changesets in the fixed @montflow/cli release group.

## Unreleased

### Changed

- Skills renamed after the CLI: `mf-create-prompts` → `mf-prompts-create`, `mf-execute-prompts` → `mf-prompts-execute`

### Added

- `mf-prompts doctor` reads `payload.json` and checks or repairs every declared skill; `doctor --check` is report-only and `mf-prompts:check` ends with it
- Initial tracked release of the `mf-prompts` CLI.

### Changed

- **Breaking:** the doctor is manifest-driven and uses the shared `@montflow/payload` engine; a locally edited packaged skill is `stale` and repair overwrites it, while an unlisted skill is user data
- Doctor statuses are one vocabulary across packages: `ok`/`missing`/`stale`/`mismatched`/`blocked` in check mode and `present`/`installed`/`repaired`/`blocked` in repair mode

### Fixed

- A `skills:` reference resolves only to a store directory containing `SKILL.md`, so an empty directory no longer verifies clean
- `/mf-prompts verify --strict` parses and threads the flag, so the slash surface can promote an unresolved reference to an error
