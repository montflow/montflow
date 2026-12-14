# Changelog

## [2.2.0] - 2026-12-13

### Changed

- Verify the `AGENTS.md` CLI rule with `mf setup --check` and list `AGENTS.md` among changed files.

## [2.1.0] - 2026-12-12

### Changed

- Check for Montflow 0.x and upgrade first, ask which skill groups to leave out, and report setup warnings.

## [2.0.0] - 2026-12-11

### Changed

- Use the published `mf setup` command for discovery, planning, installation, and repair.

## [1.1.1] - 2026-12-07

### Changed

- Use `mf mode roles set` in setup instructions.

## [1.1.0] - 2026-12-06

### Changed

- Finish step: commit `.claude/skills` symlink too (`setup.ts` now links it to `.agents/skills` for Claude Code)

## [1.0.0] - 2026-11-23

### Added

- Replaces the `mf-agentic-setup` stub: install, add, repair or check montflow utilities through `scripts/setup.ts`
