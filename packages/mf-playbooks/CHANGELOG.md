# Changelog

## 0.4.0

### Patch Changes

- Updated dependencies [[`8d3fe85`](https://github.com/montflow/montflow/commit/8d3fe8522b2cb4b0a313405ae68e98f159e9973a)]:
  - @montflow/cli@0.4.0

## 0.3.0

### Minor Changes

- [#107](https://github.com/montflow/montflow/pull/107) [`1162595`](https://github.com/montflow/montflow/commit/1162595b568e19ec7567ab2e4b979d4bebf42ad9) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - `mf playbooks show` now prints one required-context footer for the whole playbook tree. It names every descendant playbook, not only the direct children, and it unions `skills:` and `principles:` across the tree. Each skill gets a `Run: mf skills show <name>` line. The walk resolves each child through the extension store. A cycle that an extension creates prints a warning in the footer instead of looping. The new `--deep` flag appends each descendant body after its parent, and `--skip <a,b>` leaves out playbooks already in context and marks them skipped. Both flags also work on the `mf playbooks <names>` shorthand.

### Patch Changes

- Updated dependencies [[`6e0f9ad`](https://github.com/montflow/montflow/commit/6e0f9ada284aefc1d4bb123dadaab9fc53a7b1b3), [`41a6d6e`](https://github.com/montflow/montflow/commit/41a6d6ee96cfab5f19b32f02684d96e740dc3979)]:
  - @montflow/cli@0.3.0

## 0.2.0

### Patch Changes

- Updated dependencies [[`3fb7f51`](https://github.com/montflow/montflow/commit/3fb7f51e3e36afcf5c06288314c07d6ec065e839), [`84dc8f2`](https://github.com/montflow/montflow/commit/84dc8f2230d74cbb4fdbbcb319fc5fc6d95b34db)]:
  - @montflow/cli@0.2.0

## 0.0.2

### Minor Changes

- Initial standalone `@montflow/playbooks` package and `mf-playbooks` CLI: `list`, `show <names>` (and positional `mf-playbooks <names>` shorthand with comma-separated batch reads, body-only output, and required-context footer), `verify` (with optional `kind`, DAG cycle detection for `playbooks:`, and lazy principles-store verification), and `version`.
- Extension store lives at `.agents/@montflow/playbooks/extensions`; scanning `.agents/@montflow/playbooks` and `.agents/@montflow/principles` skips the reserved `extensions` directory.

Releases: published to npm via changesets in the fixed @montflow/cli release group.
