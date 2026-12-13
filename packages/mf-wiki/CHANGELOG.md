# Changelog

## 0.4.0

### Patch Changes

- Updated dependencies [[`8d3fe85`](https://github.com/montflow/montflow/commit/8d3fe8522b2cb4b0a313405ae68e98f159e9973a)]:
  - @montflow/cli@0.4.0

## 0.3.0

### Minor Changes

- [#103](https://github.com/montflow/montflow/pull/103) [`41a6d6e`](https://github.com/montflow/montflow/commit/41a6d6ee96cfab5f19b32f02684d96e740dc3979) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - New `mf wiki verify` mechanically checks wiki pages in the root `wiki/` and every `packages/*/wiki/`. It fails on a wiki with no `index.md`, an `index.md` that misses a page, a relative link that does not resolve, or a forbidden section such as Roadmap or Decisions. Read-only, non-zero on any finding.

### Patch Changes

- Updated dependencies [[`6e0f9ad`](https://github.com/montflow/montflow/commit/6e0f9ada284aefc1d4bb123dadaab9fc53a7b1b3), [`41a6d6e`](https://github.com/montflow/montflow/commit/41a6d6ee96cfab5f19b32f02684d96e740dc3979)]:
  - @montflow/cli@0.3.0

Releases: published to npm via changesets in the fixed @montflow/cli release group.
