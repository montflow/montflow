# Changelog

## 1.1.2

### Patch Changes

- Updated dependencies [[`61b7a54`](https://github.com/montflow/montflow/commit/61b7a54f52c486ab4a28c54ee78fc23c08639756)]:
  - @montflow/cli@1.1.2

## 1.1.1

### Patch Changes

- [#137](https://github.com/montflow/montflow/pull/137) [`9cf0937`](https://github.com/montflow/montflow/commit/9cf0937172a97306d48193edbf89a7168d9c083e) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Make `mf traits evaluate`, backed by an `effect/ai` `DecisionModel`, the only trait check, retire `mf-traits-apply`, replace `mf traits show` in playbook footers with `mf traits evaluate`, add `traits.evaluate` config and `doctor --check` readiness, and fix `mf mode workspace` bootstrap step resolution with `Array.isArray(step)`.

- Updated dependencies [[`9cf0937`](https://github.com/montflow/montflow/commit/9cf0937172a97306d48193edbf89a7168d9c083e)]:
  - @montflow/cli@1.1.1

## 1.1.0

### Minor Changes

- [#130](https://github.com/montflow/montflow/pull/130) [`3adb816`](https://github.com/montflow/montflow/commit/3adb816ff4426b8691e5dda9cd8dad970cc9afb4) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - `doctor` now prunes installed copies of the artifacts in a package's `retired` list, including copies that `lock.json` does not list. A copy whose hash equals the `retired` entry's `hash` or its lock hash is unedited. Repair deletes it, and `doctor --check` reports it as `stale`. `doctor` keeps an edited copy as `state=orphan` with a warning that names the release and says to move the copy to your own artifact or delete it. That warning does not fail `--check`. A retired copy is no longer reported as `state=user`. The warning for any edited orphan now ends with "Move it to your own artifact or delete it".

- [#121](https://github.com/montflow/montflow/pull/121) [`5fa1f43`](https://github.com/montflow/montflow/commit/5fa1f43b7424a9671f405fe921c1dbc640c93d28) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Add optional repository traits with `mf packages install traits` and `mf traits doctor`. Teams can scan for recurring preferences, author and verify Markdown criteria with optional author and source attribution, review criteria for mechanical enforceability, apply a saved trait to a requested scope, and reference traits in playbooks. Mode can suggest a trait when work uncovers a recurring preference that calls for judgment. Mode skips trait loading when the package is absent.

  Montflow moves its idempotency guidance into the repository's `make-operations-idempotent` trait.

  Trait packs add a required `coding` pack and an optional `effect` pack. Setup records the Effect choice under `traits.pack`, and doctor reconciles the selected packs. Repositories can override a packaged trait with a same-named extension.

### Patch Changes

- [#125](https://github.com/montflow/montflow/pull/125) [`acfe7a3`](https://github.com/montflow/montflow/commit/acfe7a3dcda60a21838d091c3395d1101ac800e3) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Each package now lists the artifacts it ships in `artifacts.json` under an `artifacts` key. The old name was `payload.json` with a `payloads` key. The published packages contain `artifacts.json` in place of `payload.json`. `doctor` installs the same artifacts as before.

- [#129](https://github.com/montflow/montflow/pull/129) [`641cfd8`](https://github.com/montflow/montflow/commit/641cfd800db089713c86b3f0207557087ce02bd4) Thanks [@DanielMontilla](https://github.com/DanielMontilla)! - Each `artifacts.json` moves to schema 2 and holds a `retired` list: one entry with `kind`, `name`, `since`, and `hash` for each artifact that a past release shipped and a later release dropped. `loadManifest` rejects schema 1 and a malformed or duplicate `retired` entry. `mf-release:check` fails when an artifact leaves `artifacts` without a `retired` entry, and prints the entry to add.

- Updated dependencies [[`acfe7a3`](https://github.com/montflow/montflow/commit/acfe7a3dcda60a21838d091c3395d1101ac800e3), [`3adb816`](https://github.com/montflow/montflow/commit/3adb816ff4426b8691e5dda9cd8dad970cc9afb4), [`b65e996`](https://github.com/montflow/montflow/commit/b65e996677d79429d49dcc01d7edc4421b757a55), [`6188f5d`](https://github.com/montflow/montflow/commit/6188f5d5f42a8c05811e12abbb7d41ff6ea0d53b), [`5fa1f43`](https://github.com/montflow/montflow/commit/5fa1f43b7424a9671f405fe921c1dbc640c93d28), [`641cfd8`](https://github.com/montflow/montflow/commit/641cfd800db089713c86b3f0207557087ce02bd4), [`29dfb4b`](https://github.com/montflow/montflow/commit/29dfb4b4955e575e24d5d14f20e02a720d5af392)]:
  - @montflow/cli@1.1.0

Releases: published to npm via changesets in the fixed @montflow/cli release group.
