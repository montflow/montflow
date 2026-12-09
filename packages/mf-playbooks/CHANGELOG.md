# Changelog

## 0.2.0

### Patch Changes

- Updated dependencies [[`3fb7f51`](https://github.com/montflow/montflow/commit/3fb7f51e3e36afcf5c06288314c07d6ec065e839), [`84dc8f2`](https://github.com/montflow/montflow/commit/84dc8f2230d74cbb4fdbbcb319fc5fc6d95b34db)]:
  - @montflow/cli@0.2.0

## 0.0.2

### Minor Changes

- Initial standalone `@montflow/playbooks` package and `mf-playbooks` CLI: `list`, `show <names>` (and positional `mf-playbooks <names>` shorthand with comma-separated batch reads, body-only output, and required-context footer), `verify` (with optional `kind`, DAG cycle detection for `playbooks:`, and lazy principles-store verification), and `version`.
- Extension store lives at `.agents/@montflow/playbooks/extensions`; scanning `.agents/@montflow/playbooks` and `.agents/@montflow/principles` skips the reserved `extensions` directory.

Releases: published to npm via changesets in the fixed @montflow/cli release group.
