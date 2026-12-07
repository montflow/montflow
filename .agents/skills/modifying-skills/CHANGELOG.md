# Changelog

## [1.3.2] - 2026-12-07

### Changed

- Use `mf skills verify` and `mf skills sync` in divergence guidance.

## [1.3.1] - 2026-11-24

### Changed

- A diverged skill also stops sync from overwriting it: `mf-skills sync` leaves a target skill carrying `metadata.diverged: true` alone and reports it `Skipped (diverged)`.

## [1.3.0] - 2026-11-23

### Added

- A skill carrying `metadata.diverged: true` is exempt from the standard; `mf-skills verify` reports `✓ diverged` rather than checking the shape.

## [1.2.0] - 2026-08-30

### Removed

- "Update AGENTS.md" pipeline step — AGENTS.md no longer part of skill registration

## [1.1.2] - 2026-08-30

### Fixed

- Audit step and reference now point to [authoring-skills conventions](../authoring-skills/SKILL.md) after its GATES.md was removed

## [1.1.1] - 2026-08-12

### Changed

- AGENTS.md step clarified: update only if already registered, never force-add (registration optional per setup-agentic-repo)

## [1.1.0] - 2026-07-24

### Added

- Added required `id` field to frontmatter

## [1.0.2] - 2026-07-09

### Fixed

- Updated `grill-me` dependency reference to `grilling` after skill rename

## [1.0.1] - 2026-07-09

### Added

- Added `executing-skills` as required dependency in frontmatter
- Added prerequisite alert after "When To Use" referencing executing-skills

## [1.0.0] - 2026-07-09

### Added

- Initial release of modifying-skills
- Pipeline for editing, updating, and auditing existing skills
- GATES.md with modification, structure, and quality validation phases
