![@montflow/traits: Your repo's preferences, written down.](../../assets/banners/traits.svg)

# @montflow/traits

Use a trait for a concrete repository preference that takes judgment to apply.
A principle might say to test observable behavior. A trait can specify where
your team observes retries in a service test.
Put criteria that a lint rule, type, test, or other mechanical check can fully
enforce in that check.

## When to use it

- Your team agrees on a preference that reviewers apply by judgment, not by a lint rule.
- You want an agent to scan the repository and propose preferences with evidence.
- You want a playbook to load the preferences that apply to its task.
- You want to change a packaged trait for your repository without editing the shipped copy.

## Get started

Install the tool. Setup names tools with `--domains`. The wizard asks
whether to add the optional Effect pack:

```bash
mf setup --domains traits
```

List the traits the repository holds, then verify the store. `verify` prints
one row per finding, so a passing store prints `0 rows`:

```text
$ mf traits list --fields name,subject
name=explain-surprises-not-statements subject="Explanatory comments in application code."
name=make-operations-idempotent subject="State-changing operations that can be rerun after success or interruption."

$ mf traits verify --human
PATH  MESSAGE
----  -------
0 rows
```

## Reference

Every command, flag, and output field is in the [command reference](CLI.md).

### Install

Run these commands at the workspace root with `@montflow/cli` installed.

```sh
mf packages install traits --dir "$PWD"
mf traits doctor --dir "$PWD"
mf traits doctor --check --dir "$PWD"
```

Doctor installs the trait skills and the required `coding` pack, which
includes `explain-surprises-not-statements`. The optional `effect` pack
includes `tag-each-failure-reason`.

The setup wizard asks whether to install the Effect pack when you select
traits. For noninteractive setup, choose `--traits-packs effect` or
`--traits-packs none` on the first run. Later runs can reuse the saved
choice.

```sh
mf setup --plan --domains traits --traits-packs effect
mf setup --apply --domains traits --traits-packs effect
```

To change the choice directly, set `traits.pack.effect` in
`.agents/@montflow/config.json` and rerun `mf traits doctor`.

```json
{ "traits": { "pack": { "coding": true, "effect": true } } }
```

Commit the config, the generated `.agents/@montflow/lock.json`, and any
repository traits in `.agents/traits/*.md`.

### Override a packaged trait

`mf traits modify <name>` creates an extension for a packaged trait. You can
also put a complete trait file at
`.agents/@montflow/traits/extensions/<name>.md`. Extensions take precedence
over same-named repo traits and packaged copies. Existing files in
`.agents/traits/` take precedence over packaged copies.

Commit the extension. Doctor refreshes the managed copy in
`.agents/@montflow/traits/` and leaves the extension alone. Disabling a pack
retires its managed copies, while the extension remains a repository trait.

### Walk through a scan and an edit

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

Use `mf-traits-review` to review one trait, a list of traits, the whole store,
or a draft for mechanical enforceability. Ask the agent to use
`mf-traits-apply` with a trait name and a target such as a directory, package,
or the entire repository.

### Reference a trait in a playbook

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

### Format and attribution

Harry Solovay and the Crosshatch Traits contributors created
[Traits](https://traits.sh/). Montflow independently implements the core
fields of the [upstream format](https://github.com/crosshatch/traits/blob/eb1dd94b30d6c0d996e728a9ba212a03eb78693b/traits/Trait.ts).
The upstream project uses the [Apache-2.0 license](https://github.com/crosshatch/traits/blob/main/LICENSE).

Each `.agents/traits/<name>.md` starts with YAML between two `---` lines.
Use lowercase letters and digits separated by single hyphens, up to 80
characters, without a `trait-` prefix. The filename stem must match `name`.
Use nonblank strings for `subject`, `requirement`, `purpose`, and optional
`applicability`, `author`, and `source`. Use `author` to credit a person or
team and `source` for the origin, such as a path, link, or commit. On create or
modify, pass them as `--author` and `--source`. Keep one criterion in
`requirement` and supporting Markdown after the closing delimiter.

Montflow rejects extra frontmatter keys and YAML aliases. It exposes the
supporting Markdown as `body` in the [CLI](CLI.md). Modifying a trait
rewrites YAML formatting and drops YAML comments. Keep durable notes in
the Markdown body. Verification checks structure and names. Reviewers judge
whether the criterion fits the change.
