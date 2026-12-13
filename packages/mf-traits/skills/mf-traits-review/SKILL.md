---
name: mf-traits-review
description: Reviews proposed or saved traits for clarity, scope, and mechanical enforceability. Use before authoring a trait or when auditing one, several, or all repository traits.
id: bb4dc06996109997
author: montflow
version: 1.0.0
license: MIT
groups:
  - conventions
---

# When To Use

Use for a draft or for a review of named traits or the whole trait store. A trait is one concrete repository preference whose application requires judgment about intent, context, or tradeoffs. A rule with a reliable mechanical pass/fail test belongs in lint, types, tests, or another automated check. A broad principle needs a narrower, observable criterion before it qualifies.

# Pipeline

1. Review the supplied draft, or read saved traits with `mf traits show <a,b> --dir "$PWD"`. Use `mf traits list --dir "$PWD"` for the whole store and when checking for overlap. For saved traits, run `mf traits verify` at the requested scope (repeat with one name per call for a subset). Verification checks file structure. Review the substance using the steps below.
2. Check that the subject identifies what to assess, the requirement gives one standalone criterion, the purpose explains its value, and the scope and exceptions let a reviewer recognize applicable cases. Compare related traits for overlap or conflicts.
3. Inspect the repository's lint, type, test, and CI checks. Try to describe a concrete rule with inputs, a pass/fail predicate, and exceptions. Test the proposed predicate against a compliant case, a violation, and relevant exceptions or near misses. A custom or type-aware lint rule counts if it can reliably decide the full requirement. The absence of an existing rule is insufficient evidence that judgment is required.
4. Give each trait a finding with the supporting cases and one disposition. **Keep** when you can name the judgment a reviewer must make and show where a mechanical check would misclassify a case. **Automate** when a check can reliably enforce the full criterion, identifying the existing or proposed check. **Revise** when the rule is mixed, vague, or lacks evidence. Identify any automatable portion and propose wording for the remaining judgment.
5. Return findings and leave files unchanged. Accepted trait revisions go through `mf-traits-modify`. For example, lint can flag a banned import. Choosing where to observe retries in service tests requires understanding which boundary represents one attempt.
