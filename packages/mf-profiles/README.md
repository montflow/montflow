# @montflow/profiles

Effect-first agent profile primitives for OpenCode — profile descriptors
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

## Surfaces

- `/mf-profiles <subcommand> …` — the slash command in the OpenCode host.
- `mf profiles list --fields name,description` — the same command as a binary.
- `profile_execute` — run a stored profile on a task in a native session.

Output and exit codes follow the [output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md).

## Payload

`packages/mf-profiles/artifacts.json` declares the six reviewer profiles as
`profile` payload. `mf profiles doctor` installs or repairs them under
`.agents/@montflow/profiles/`; `mf profiles doctor --check` is report-only and
is what `mf-profiles:check` runs. A manifest-owned profile edited locally is
`stale` and repair overwrites it; a profile in the same store that the
manifest neither ships nor retires is user data and is never deleted.

## Storage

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

Every command, flag, and output field is listed in the generated
[CLI.md](./CLI.md); `bun run mf-cli-reference` regenerates it.

## Status

Private (`0.0.2`), source-only — no build step: a local-path OpenCode install
loads the `.ts` files directly. Run `bun install` from the repo root for
dependencies, then `turbo` `test` / `ts:check` cover this package like the rest.
