---
name: tag-each-failure-reason
subject: Expected failures produced by application-owned Effect code.
requirement: Give each distinct expected failure reason its own tagged error or tagged variant. Include the details callers need to respond and format human-readable messages at the presentation boundary.
purpose: Let consumers branch exhaustively on stable types and assert structured failure details in tests.
applicability: An upstream error can share a tag when every caller handles it the same way. Unexpected defects fall outside the expected error channel. Render any externally fixed message at the boundary.
author: Devin Jameson
source: https://github.com/devinjameson/effect-traits/blob/b85cebcae094f12fb21252d480bb024a2ad29349/.agents/traits/tag-each-failure-reason.md
---
