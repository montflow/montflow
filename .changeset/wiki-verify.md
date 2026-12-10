---
"@montflow/cli": minor
"@montflow/wiki": minor
---

New `mf wiki verify` mechanically checks wiki pages in the root `wiki/` and every `packages/*/wiki/`. It fails on a wiki with no `index.md`, an `index.md` that misses a page, a relative link that does not resolve, or a forbidden section such as Roadmap or Decisions. Read-only, non-zero on any finding.
