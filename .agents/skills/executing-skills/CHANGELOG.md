# Changelog

## [1.2.1] - 2026-12-07

### Changed

- Unified CLI commands for listing and inspecting skills.

## [1.2.0] - 2026-11-03

### Changed

- Skill identification tries `mf-skills list` first and falls back to Glob/Grep only when the binary is unavailable, stating the fallback

## [1.1.0] - 2026-07-24

### Added

- Added required `id` field to frontmatter

## [1.0.0] - 2026-07-08

### Added

- Initial release of executing-skills
- Pipeline for identifying, loading, executing, and verifying skills
- Mandatory gate execution step
