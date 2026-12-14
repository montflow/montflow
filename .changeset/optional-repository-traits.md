---
"@montflow/traits": minor
"@montflow/cli": minor
"@montflow/playbooks": minor
"@montflow/mode": minor
---

Add optional repository traits with `mf packages install traits` and `mf traits doctor`. Teams can scan for recurring preferences, author and verify Markdown criteria with optional author and source attribution, review criteria for mechanical enforceability, apply a saved trait to a requested scope, and reference traits in playbooks. Mode can suggest a trait when work uncovers a recurring preference that calls for judgment. Mode skips trait loading when the package is absent.

Montflow moves its idempotency guidance into the repository's `make-operations-idempotent` trait.

Trait packs add a required `coding` pack and an optional `effect` pack. Setup records the Effect choice under `traits.pack`, and doctor reconciles the selected packs. Repositories can override a packaged trait with a same-named extension.
