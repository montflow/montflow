# Changelog

## 0.0.2

### Minor Changes

- Initial standalone `@montflow/playbooks` package and `mf-playbooks` CLI: `list`, `show <names>` (and positional `mf-playbooks <names>` shorthand with comma-separated batch reads, body-only output, and required-context footer), `verify` (with optional `kind`, DAG cycle detection for `playbooks:`, and lazy principles-store verification), and `version`.
- Extension store lives at `.agents/@montflow/playbooks/extensions`; scanning `.agents/@montflow/playbooks` and `.agents/@montflow/principles` skips the reserved `extensions` directory.

Releases: this package is versioned and tagged by changesets but never published to npm; run the CLIs from a git checkout.
