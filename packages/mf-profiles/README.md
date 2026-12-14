![@montflow/profiles: Agent roles, versioned.](../../assets/banners/profiles.svg)

# @montflow/profiles

`mf profiles` keeps each agent role as a `PROFILE.md` file under
`.agents/@montflow/profiles/`, checks its shape, and runs it on a task.

## When to use it

- You want a reviewer or helper role that every agent in the repository can load by name.
- You want to check that a profile only names skills that exist.
- You want to start a stored profile on a task in its own session.
- You want the reviewer profiles Montflow ships, kept up to date.

## Get started

Install the tool. Setup names tools with `--domains`:

```bash
mf setup --domains profiles
```

List the installed profiles. The `mf-mode-*` profiles come from the `mode`
tool, and the `mf-profiles-*` profiles come from this package:

```text
$ mf profiles list --fields name
name=mf-mode-comment-sicko
name=mf-mode-generic-worker
name=mf-profiles-bookkeeper
name=mf-profiles-documentation-reviewer
name=mf-profiles-effect-reviewer
name=mf-profiles-generic-reviewer
name=mf-profiles-language-quality-reviewer
name=mf-profiles-pattern-consistency-reviewer
```

## Reference

Every command, flag, and output field is listed in the generated
[command reference](CLI.md); `bun run mf-cli-reference` regenerates it.

### What the package holds

Effect-first agent profile primitives for OpenCode: profile descriptors
(`make`, `rename`) and slug helpers (`isValidName`, `slugify`), the profile
store, the `mf profiles` command, native agent registration, and the
`profile_execute` tool.

```typescript
import { Profiles } from '@montflow/profiles';
import { Effect } from 'effect';

const program = Effect.gen(function* () {
  const profile = Profiles.make('code-reviewer', 'Reviews code for bugs');
  return yield* Profiles.rename(profile, 'security-auditor');
});
```

### Surfaces

- `/mf-profiles <subcommand> …`: the slash command in the OpenCode host.
- `mf profiles list --fields name,description`: the same command as a binary.
- `profile_execute`: run a stored profile on a task in a native session.

Output and exit codes follow the [output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md).

### Payload

`packages/mf-profiles/artifacts.json` declares six profiles, the bookkeeper and
five reviewers, as `profile` payload. It also declares the `mf-profiles-create`
and `mf-profiles-modify` skills. `mf profiles doctor` installs or repairs them
under `.agents/@montflow/profiles/` and `.agents/skills/`;
`mf profiles doctor --check` is report-only and is what `mf-profiles:check`
runs. A manifest-owned profile edited locally is `stale` and repair overwrites
it; a profile in the same store that the manifest neither ships nor retires is
user data and is never deleted.

### Storage

One directory per profile, one file per profile:

```text
.agents/@montflow/profiles/<kebab-case-name>/PROFILE.md
```

`<name>` must match `^[a-z0-9]+(-[a-z0-9]+)*$`, else commands fail. Slugify
first: lowercase, non-alphanumeric runs to a single `-`, trim edge `-`.

`mf profiles verify` checks the `PROFILE.md` shape and every declared skill
against `.agents/skills/`. Montflow skills (`mf-*`) must satisfy the full skill
standard; generic and vendored skills only have to exist. `--dir` is the
workspace root; the store is `<root>/.agents/@montflow/profiles`.

### Status

Version `1.0.0`, published as `@montflow/profiles`. Bun and a local-path
OpenCode install load the `.ts` files directly through the `bun` export
condition. `build` bundles `dist/`, which the `import` and `default`
conditions load. Run `bun install` from the
repo root for dependencies, then `turbo` `test` and `ts:check` cover this
package like the rest.
