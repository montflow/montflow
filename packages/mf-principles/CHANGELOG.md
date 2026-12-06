# Changelog

Releases: this package is versioned and tagged by changesets but never published to npm; run the CLIs from a git checkout.

## Unreleased

### Added

- Standalone `mf-principles` CLI (`@montflow/principles`) for reading, listing, and verifying `.agents/@montflow/principles` and local extensions in `.agents/@montflow/principles/extensions`
- Batch principle reads via `mf-principles <names>` and `mf-principles show <names>` (single slug or comma-separated slugs) with body-only output (YAML frontmatter stripped)
