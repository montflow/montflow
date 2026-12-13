# @montflow/traits

Use a trait for a concrete repository preference that takes judgment to apply.
A principle might say to test observable behavior. A trait can specify where
your team observes retries in a service test.

## Install

Run these commands at the workspace root with `@montflow/cli` installed.

```sh
mf packages install traits --dir "$PWD"
mf traits doctor --dir "$PWD"
mf traits doctor --check --dir "$PWD"
```

Doctor installs `mf-traits-create`, `mf-traits-modify`, and `mf-traits-scan`.
Commit the generated `.agents/@montflow/lock.json` and your
`.agents/traits/*.md` files. Doctor manages only the skills. No config key,
Mode installation, or separate skills package is required.

## Walk through a scan and an edit

1. Ask an agent to use `mf-traits-scan`. It reads instructions, contributor
   guides, representative code, checks, existing traits, and available history.
   It returns proposals in the conversation and stops without writing files.
2. Review the evidence. In an example checkout, `AGENTS.md:1` asks reviewers
   to check retries at the service boundary. Both `src/checkout.test.ts:4` and
   `src/import.test.ts:4` count calls to a fake service. No existing trait
   covers retries. The tests check specific counts, but reviewers still choose
   where to observe attempts. The proposed criterion applies to service tests
   and excludes tests of the schedule itself.
3. Once the team accepts the proposal, use `mf-traits-create`. Check for
   overlap before creating the file.

```sh
mf traits list --dir "$PWD"
mf traits create retry-attempts --dir "$PWD" \
  --subject 'Service retry tests' \
  --requirement 'Observe retries through calls to the service dependency.' \
  --purpose 'Keep tests stable across schedule changes.' \
  --applicability 'Exclude tests of the schedule.' \
  --body 'See src/checkout.test.ts:4 and src/import.test.ts:4.'
mf traits verify retry-attempts --dir "$PWD"
```

4. Use `mf-traits-modify` to narrow the scope. Read back the record to check
   that the original criterion and evidence remain.

```sh
mf traits modify retry-attempts --dir "$PWD" \
  --applicability 'Exclude schedule and transport tests.'
mf traits show retry-attempts --json --dir "$PWD"
mf traits verify --dir "$PWD"
```

## Reference a trait in a playbook

Add this list to the frontmatter of a playbook or a local extension under
`.agents/@montflow/playbooks/extensions/<name>/PLAYBOOK.md`.

```yaml
traits:
  - retry-attempts
```

`mf playbooks show <name>` lists the required names in its footer.
Mode checks the `traits` row in `mf packages list --json --dir "$PWD"`.
When `installed` is true, Mode reads the traits with `mf traits show` and
`mf playbooks verify` reports unresolved names. Otherwise, playbooks run
without loading traits.

## Format and attribution

Harry Solovay and the Crosshatch Traits contributors created
[Traits](https://traits.sh/). Montflow independently implements the core
fields of the [upstream format](https://github.com/crosshatch/traits/blob/eb1dd94b30d6c0d996e728a9ba212a03eb78693b/traits/Trait.ts).
The upstream project uses the [Apache-2.0 license](https://github.com/crosshatch/traits/blob/main/LICENSE).

Each `.agents/traits/<name>.md` starts with YAML between two `---` lines.
Use lowercase letters and digits separated by single hyphens, up to 80
characters, without a `trait-` prefix. The filename stem must match `name`.
Use nonblank strings for `subject`, `requirement`, `purpose`, and optional
`applicability`. Keep one criterion in `requirement` and supporting Markdown
after the closing delimiter.

Montflow rejects extra frontmatter keys and YAML aliases. It exposes the
supporting Markdown as `body` in the [CLI](CLI.md). Modifying a trait
rewrites YAML formatting and drops YAML comments. Keep durable notes in
the Markdown body. Verification checks structure and names. Reviewers judge
whether the criterion fits the change.
