---
name: explain-surprises-not-statements
subject: Explanatory comments in application code.
requirement: Keep a comment when it explains a fact a reader cannot infer locally from clear code, such as an upstream quirk, an ordering dependency, or the reason for a workaround. Put ordinary behavior in names and structure, and keep each remaining comment focused on the missing fact.
purpose: Keep explanations of hidden constraints easy to spot and maintain.
applicability: Preserve directives, license headers, required provenance links, and comments in unmodified third-party files. Follow the library's documentation policy for its published API.
author: Devin Jameson
source: https://github.com/devinjameson/effect-traits/blob/b85cebcae094f12fb21252d480bb024a2ad29349/.agents/traits/explain-surprises-not-statements.md
---
