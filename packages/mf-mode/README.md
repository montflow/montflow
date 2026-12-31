![@montflow/mode: Agents that follow playbooks.](../../assets/banners/mode.svg)

# @montflow/mode

**mf-mode** is a way of working you switch an agent into: `/mf-mode <task>`.
The agent states the goal, picks a playbook, follows its steps, delegates to
subagents, checks its own work, and replies in a fixed format.

## When to use it

Use mf-mode for work that needs rigor:

- A bug you cannot see yet.
- A feature across several modules.
- A refactor.
- A performance problem.
- Work you want split across subagents on other harnesses or models.

For a one-line edit, plain prompting is cheaper.

## Get started

Install the tool. Setup names tools with `--domains`. The `mode` tool
includes `skills`, `profiles`, `principles`, and `playbooks`.

```bash
mf setup --domains mode
```

Installing montflow with the [setup prompt](../../README.md#agentic) installs
all of it with one `mf mode doctor`.

Start a task in your coding agent:

```text
/mf-mode fix the flaky retry test in packages/api and open a PR
/mf-mode add a CSV export to the reports page
```

Check which harness and model a delegated step would use. With no roles set,
each role resolves to its default on the harness you are in:

```text
$ mf mode roles resolve bug-fix
role=bug-fix source=default current=claude-code seat=1 run=native harness=claude-code model=default effort="" skipped="" next="spawn with your subagent tool on the bug-fix default in the mf-mode Subagents section"

$ mf mode verify
section=roles level=info path=…/.agents/@montflow/config.json message="No mode.roles in the config: every role uses its defaults." fix=""
section=workspace level=ok path=…/.agents/@montflow/config.json message="no issues" fix=""
```

`/mf-mode-help` explains any part of mf-mode, which skill to use for a job,
and how to cut costs.

## Reference

Every command, flag, and output field is in the [command reference](CLI.md).
[PLAYBOOKS.md](PLAYBOOKS.md) indexes every playbook.

### What the package installs

This package ships everything mf-mode needs, and the `mf mode` commands that make its
mechanical decisions and reads its principle and playbook stores:

| What                                                                | Where it is installed                                                   | Installed by               |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------- | -------------------------- |
| The `mf-mode` skill and 37 `mf-mode-*` skills                       | `.agents/skills/`                                                       | `mf mode doctor`           |
| `mf-mode-generic-worker`, the subagent every delegating step spawns | `.agents/@montflow/profiles/`                                           | `mf mode doctor`           |
| `mf-mode-comment-sicko`, the comment reviewer                       | `.agents/@montflow/profiles/`                                           | `mf mode doctor`           |
| `mf-mode-senior-researcher`, the research lead                      | `.agents/@montflow/profiles/`                                           | `mf mode doctor`           |
| `mf-mode-junior-researcher`, the narrow evidence researcher         | `.agents/@montflow/profiles/`                                           | `mf mode doctor`           |
| `mf-mode-experimentalist`, the deep-research experimenter           | `.agents/@montflow/profiles/`                                           | `mf mode doctor`           |
| 23 principles                                                       | `.agents/@montflow/principles/`                                         | `mf mode doctor`           |
| 28 playbooks ([index](PLAYBOOKS.md))                                | `.agents/@montflow/playbooks/`                                          | `mf mode doctor`           |
| Your roles: which harness and model run each kind of subagent       | `mode.roles` in `.agents/@montflow/config.json`                         | `mf mode roles set`        |
| Your workspace and issue providers (presets or custom scripts)      | `~/.config/montflow/workspace.json` + `mode.workspace` in `config.json` | `mf mode workspace verify` |

### What the agent does

```mermaid
flowchart TD
    start(["/mf-mode {task}"]) --> goal["States the goal and the<br/>smallest change that meets it"]
    goal --> match{"Which playbook fits?<br/>(mf playbooks list)"}
    match -- "bug-fix, feature, refactoring, …" --> steps["Copies the playbook's steps<br/>into its todo list"]
    match -- "none, or a large job" --> figure["figure-it-out playbook<br/>plans the work first"]
    figure --> steps
    steps --> work["Works the steps"]
    work --> skills["Uses mf-mode-* skills<br/>when their trigger appears"]
    work --> principles["Reads each principle<br/>before applying it"]
    work --> delegate["Hands parts to subagents<br/>(see Delegation)"]
    skills --> verify["Runs the checks itself"]
    principles --> verify
    delegate --> verify
    verify --> reply["Replies: goal first, the principles<br/>it used, evidence for each claim"]
    reply --> pr["Opens a PR<br/>(opening-a-pr playbook)"]
```

The agent reads a playbook with `mf playbooks <name>` and each principle with
`mf principles <a,b>`. It routes work to `mf-mode-*` skills by trigger, such
as architect, swarm, arena, interrogate, unslop, and no-comments. Each
subagent reads `worker.md` first.

What you will see:

- **The first message restates the goal.** If it is wrong, correct it there;
  everything after builds on it.
- **A todo list copied from a playbook.** You can follow progress against it.
- **Subagents.** Parts of the work run in parallel or on other models. The
  lead reviews every diff before using it.
- **A reply with evidence.** Each claim is marked measured, inferred, or a
  guess. Principles it applied are named, with the choice each one changed.
- **Few questions.** It makes reversible choices itself and says why. It stops
  for you only before deploys, deleting data, force-pushes, or sending
  messages outside the repository.

### Measure a run

```text
/mf-mode --report fix the flaky retry test in packages/api and open a PR
```

`--observe` keeps a trace of the run. The lead and its workers append one JSON
line per phase, worker, CI run, check, friction and decision to a scratch
file (the `mf-mode-observe` skill). `--report` turns on `--observe` and, at
the end, runs `mf mode report` on the trace: a self-contained HTML page with a
timeline, a paths diagram, per-worker stats and friction, a PNG of its summary
and a PDF of the page (the `mf-mode-report` skill). The PNG and PDF go in the
PR body under `## Proof`.

### Read the PR at a glance

Every PR an mf-mode agent opens follows one standard, printed by
`mf mode pr template`:

| Section        | Holds                                                         |
| -------------- | ------------------------------------------------------------- |
| `Summary`      | What changed and why, in at most three sentences              |
| `What changed` | One bullet per change a reviewer would look for               |
| `Decisions`    | Each choice a reviewer would question, and why (optional)     |
| `Proof`        | Screenshots, the report PNG and PDF, links to runs (optional) |
| `Blast Radius` | What else it touches or could break, and how to back it out   |
| `Verification` | The commands that ran and their results                       |
| `Follow-ups`   | What is left, and who does it (optional)                      |

`mf mode pr check` holds a body to it before the agent publishes: errors
(a missing section, a placeholder, over 40 lines, no command in Verification)
exit non-zero, and hints (no proof, a wall of text) say what to fix.
Proof goes up with `gh pr create --attach` or `gh pr edit --attach`: images
and videos land in GitHub's attachment store and render inline. GitHub refuses
PDFs there, so the report PDF stays local. Proof never goes to a branch.

### Delegation: who runs each subagent

Every delegated step names a **role**, such as `bug-fix` or
`interrogate-reviewers`. A role says which harness (Claude Code, Codex,
OpenCode, Pi) and which model run that kind of subagent. The persona is
always a profile, usually `mf-mode-generic-worker`; research playbooks use
`mf-mode-senior-researcher`, `mf-mode-junior-researcher`, and, in
`deep-research`, `mf-mode-experimentalist`.

The agent never decides the harness or model itself. It asks the CLI:

```mermaid
sequenceDiagram
    participant Lead as Lead agent (your session)
    participant CLI as mf mode
    participant Here as Subagent, same harness
    participant There as Other harness (headless)
    Lead->>CLI: mf mode roles resolve bug-fix
    CLI-->>Lead: role=bug-fix … seat=1 run=native … next="spawn with your subagent tool…"
    Lead->>Here: spawn mf-mode-generic-worker on that model
    Here-->>Lead: report
    Lead->>CLI: mf mode roles resolve interrogate-reviewers
    CLI-->>Lead: role=interrogate-reviewers … seat=2 run=dispatch harness=codex … next="mf mode dispatch …"
    Lead->>CLI: mf mode dispatch interrogate-reviewers --seat 2 --brief brief.md
    CLI->>There: codex exec --model … (brief on stdin)
    There-->>CLI: final report
    CLI-->>Lead: report on stdout
```

- **`native`**: the seat runs on the harness you are already in, so the lead
  spawns it with its own subagent tool.
- **`dispatch`**: the seat runs on another installed harness. `mf mode dispatch` starts it headless in the repository and returns its report.
- **`dropped`**: no harness in the seat's list is available. The lead skips it
  and says so.

#### The roles

| Role                    | Used for                                                     | Seats   |
| ----------------------- | ------------------------------------------------------------ | ------- |
| `feature`               | Feature and refactoring playbooks                            | 1       |
| `bug-fix`               | Bug fix playbook                                             | 1       |
| `perf-issue`            | Perf playbook                                                | 1       |
| `hillclimb`             | Hillclimb playbook                                           | 1       |
| `judgment`              | Prose and judgment calls                                     | 1       |
| `swarm-workers`         | Mechanical edits, swarm workers, every verification          | 1       |
| `orchestrator`          | Fallback session `mf mode workspace spawn` launches          | 1       |
| `senior-researcher`     | Research lead launched by `mf mode workspace spawn` when set | 1       |
| `junior-researcher`     | Narrow researchers dispatched by the senior researcher       | 1       |
| `experimentalist`       | Deep-research experiments that settle conflicting claims     | 1       |
| `arena-runners`         | `mf-mode-arena` candidates                                   | a panel |
| `arena-judges`          | `mf-mode-arena`'s cross-judge                                | a panel |
| `interrogate-reviewers` | `mf-mode-interrogate` adversaries                            | a panel |

A role you have not set uses the defaults in the `mf-mode` skill on the
harness you are in: the strongest model at high effort, one step lower for
mechanical edits, three vendors for a panel when the harness offers them.
The three research roles ship unset: set them with `mf mode roles set`.
`mf mode workspace spawn` launches `senior-researcher` when set, else
`orchestrator` when set, else the harness you run in. An unset junior
researcher or experimentalist resolves to the current harness defaults.

#### Choosing harnesses and models

Each **seat** is a list of harness-and-model choices in order of preference.
The first one whose harness is available wins:

```mermaid
flowchart LR
    seat["seat: claude-code:opus:xhigh, codex:gpt-5.5:high"] --> a{"In Claude Code<br/>right now?"}
    a -- yes --> native["native: opus, xhigh"]
    a -- no --> b{"claude CLI<br/>installed?"}
    b -- yes --> d1["dispatch to Claude Code"]
    b -- no --> c{"In Codex, or<br/>codex CLI installed?"}
    c -- yes --> d2["gpt-5.5, high<br/>(native in Codex, else dispatch)"]
    c -- no --> drop["dropped"]
```

Set roles from the repository root (the checkout command is
`bun run --cwd .agents/@montflow/references/montflow/source/apps/cli cli mode`):

```bash
# One seat: prefer Claude Code on opus, fall back to Codex
mf mode roles set bug-fix --seat claude-code:opus:xhigh,codex:gpt-5.5:high

# A panel: one --seat per reviewer, each on a different vendor
mf mode roles set interrogate-reviewers \
  --seat claude-code:fable:high \
  --seat codex:gpt-5.5:high,opencode:openai/gpt-5.5 \
  --seat opencode:google/gemini-4-neon

mf mode roles show                                   # what is set
mf mode roles resolve interrogate-reviewers --human   # what would run from here
mf mode roles unset bug-fix                     # back to the default
```

A choice is `harness:model[:effort]`. `set` refuses one its harness cannot
run, such as `fable` under `codex`, and writes nothing:

| Harness       | Models                                         | Effort                                        |
| ------------- | ---------------------------------------------- | --------------------------------------------- |
| `claude-code` | `opus`, `sonnet`, `haiku`, `fable`, `claude-*` | `low` `medium` `high` `xhigh` `max`           |
| `codex`       | `gpt-*`, `o*`, `codex-*`                       | `minimal` `low` `medium` `high` `xhigh`       |
| `opencode`    | `provider/model`                               | any variant name (sent as `model#variant`)    |
| `pi`          | `provider/model`                               | `off` `minimal` `low` `medium` `high` `xhigh` |
| `antigravity` | `gemini-*`, `claude-*` (from `agy models`)     | `low` `medium` `high` `xhigh` `max`           |

Roles are committed with the repository in `config.json`, so every agent in
the repository resolves the same seats.

### Principles and playbooks

Both are markdown stores under `.agents/@montflow/`, read and verified through
`mf principles` and `mf playbooks`. Both support `list`, `show`, and `verify`.
Installing them is `mf mode doctor`.

```
.agents/@montflow/principles/<name>/PRINCIPLE.md
.agents/@montflow/playbooks/<name>/PLAYBOOK.md
```

Agents read both only through `mf principles show <a,b>` and
`mf playbooks show <a,b>`, never by path, so a repository can change what they
read without editing the shipped copies (see [Extensions](#extensions)).

A **principle** is a short conditional rule ("Apply when debugging. Fix the
fault, not where it surfaced."): frontmatter `name` (kebab-case, equal to the
directory) and `description` (opens with `Apply when`, `Apply before` or
`Apply to`), one `# Title`, and a body. A body over 60 lines is a warning.

A **playbook** is a procedure run end to end: frontmatter `name` and
`description`, optional `skills`, `principles` and `playbooks` lists, one
`# Title`, a framing paragraph, the steps, and an optional non-empty
`## Reply`. Every reference must exist in the same workspace:

| Field        | Must exist at                                      |
| ------------ | -------------------------------------------------- |
| `skills`     | `.agents/skills/<name>/SKILL.md`                   |
| `principles` | `.agents/@montflow/principles/<name>/PRINCIPLE.md` |
| `playbooks`  | `.agents/@montflow/playbooks/<name>/PLAYBOOK.md`   |

```bash
mf principles list [--dir <root>]                        # one `name=… source=… description=…` record per principle
mf principles show <a,b> [--dir <root>]                       # body-only (batch supported)
mf principles verify [<name>] [--all] [--dir <root>]
mf playbooks list [--dir <root>]                         # one `name=… description=… source=…` record per playbook
mf playbooks show <a,b> [--dir <root>]                        # body-only + required-context footer (batch supported)
mf playbooks verify [<name>] [--all] [--dir <root>]
```

`list` and `verify` also take the global `--human`, `--verbose`, `--json`,
`--fields` and `--count`; `show` prints Markdown unchanged and ignores them.
A sample of `principles`, with its exit codes (the playbook sample is in [PLAYBOOKS.md](PLAYBOOKS.md)):

```text
$ mf principles list --name attack-the-premise --fields name,source
name=attack-the-premise source=shipped
```

`principles verify --all` prints one row per error or warning. Any error exits
`1`; a passing store exits `0`. A usage error exits `2`.

A locally edited shipped file is `stale` and `doctor` overwrites it; a
principle or playbook that the package neither ships nor retires is user data
and is never touched. `doctor` deletes an unedited copy of a retired one, and keeps
an edited copy with a warning.

### Extensions

A repository that uses mf-mode changes a shipped playbook or principle, or adds
its own, in an extension store it owns and commits:

```
.agents/@montflow/playbooks/extensions/<name>/PLAYBOOK.md
.agents/@montflow/principles/extensions/<name>/PRINCIPLE.md
```

`doctor` never writes, repairs or deletes anything there, and the generated
`.gitignore` block never ignores it. `list`, `show`, `verify` and playbook
reference resolution read the extension store first, then the shipped store.

| Extension frontmatter | What `show <name>` prints                                                                                                                                                                            |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| no `extends`          | The extension alone. It replaces the shipped entry of the same name (`source=extension replaces=<name>`), or adds a new one (`source=extension`).                                                    |
| `extends: <shipped>`  | The shipped entry, its `skills`, `principles` and `playbooks` lists unioned with the extension's, and the extension body appended under `## Local additions` (`source=extension extends=<shipped>`). |

`show` always prints the `source=` line first, and `list` carries the origin in
every record's `source` field. A shipped entry prints `source=shipped`.

```markdown
---
name: feature
description: 'New or changed behavior, built from a named data shape.'
extends: feature
principles:
  - our-release-rule
---

- Run `make e2e` before opening the PR.
```

`verify` holds each extension to the same PLAYBOOK.md or PRINCIPLE.md standard,
checked on what `show` prints, plus `extends` naming a shipped entry and every
reference resolving. An `extends` extension adds no `# Title` of its own. The
shipped copies keep the byte-exact `doctor --check`, so a local edit under
`.agents/@montflow/playbooks/` or `principles/` still fails it: change the
behavior through an extension instead.

### Commands

```bash
mf mode doctor [--check] [--dir <root>]                 # install or check the skills, profiles, principles and playbooks
mf mode verify [--dir <root>]                           # roles, workspace config, principles and playbooks in one run; non-zero on any error
mf mode roles show [--dir <root>]                       # every role: its seats, or `default`
mf mode roles set <role> --seat <spec> [--seat <spec>…]  # spec: harness:model[:effort],… in preference order
mf mode roles unset <role>                               # back to the defaults
mf mode roles verify [--dir <root>]                      # non-zero on any error; no file is valid
mf mode roles resolve <role> [--harness <h>]
mf mode dispatch <role> --seat <n> --brief <file> [--profile <name>|none] [--read-only] [--harness <h>] [--dry-run]
mf mode report <trace> [--out <dir>] [--title <t>] [--browser <path>] [--no-images] [--dir <root>]
mf mode pr template                                     # the PR body skeleton
mf mode pr check --body-file <file> [--title <t>]       # errors exit non-zero; hints never do
mf mode research check --workspace <name> --mode <light|deep> [--dir <root>]  # validate a research report and ledgers
mf mode workspace resolve [--dir <root>]                         # active workspace provider and slot readiness
mf mode workspace verify [--dir <root>]                  # validate merged global + repo workspace.json
mf mode workspace open --name <name> [--type <t>] [--base <ref>] [--cwd <p>] [--focus] [--space <s>] [--dry-run]
mf mode workspace spawn --name <name> [--type <t>] [--base <ref>] [--cwd <p>] [--prompt <p>] [--harness <h>] [--focus] [--space <s>] [--dry-run]
                                                                  # escape hatch: [--command <c>] [--arg <a>...] launches a raw command instead
mf mode workspace close [--cwd <p>] [--id <id>] [--dry-run]
mf mode workspace bootstrap [--cwd <p>] [--dry-run]              # run configured worktree.bootstrap steps inside worktree.shell
mf mode issue resolve [--dir <root>]                             # active issue-tracker provider and slot readiness
mf mode issue create --title <t> [--body <b>|--body-file <f>] [--label <l>...] [--assignee <a>...] [--repo <r>] [--team <t>] [--dry-run]
mf mode issue view <id> [--repo <r>] [--dry-run]
```

Every command prints `key=value` records and takes the global `--human`,
`--verbose`, `--json`, `--fields` and `--count`. `pr template` and a real
`dispatch` run print raw text instead. Failures go to stderr as `error:` plus a
`fix:` line. Output follows the [output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md).
Exit codes: `0` ok, `1` a check failed or the store drifted, `2` usage error.

`workspace spawn` launches the `senior-researcher` role's harness, model and effort when set, else the `orchestrator` role's when set, else the harness you run in, with `--prompt` as its first message; pass `--harness` only when that harness cannot be detected. With `--cwd "$PWD"` it launches in that existing current worktree without creating a new git worktree, bootstrap, or snatch.

`research check` validates `scratchpad/<workspace>/report.md` and any ledgers in the same directory against the research report contract: required headings including `What to spot-check`, the `light` 120-line or `deep` 250-line cap, placeholder markers, at least one Mermaid diagram and Markdown table, cited source IDs against `sources.tsv` or an inline source table, claim labels and sources or explicit `gap` in `claims.tsv`, valid conflict statuses in `conflicts.tsv`, and local Markdown links. The `mf-mode-research` skill defines the schema, ledgers, report template, verification pass, plan artifact, and budgets shared by the research playbooks and profiles. One record prints per failure with a fix, and a clean run prints one `ok` summary.

### Workspace and issue-tracker providers

Playbooks stay 100% tool-agnostic by delegating workspace management (`mf mode workspace open|spawn|close|resolve`) and issue tracking (`mf mode issue create|view|resolve`) to a merged config:

- Global personal default: `~/.config/montflow/workspace.json` (or `$XDG_CONFIG_HOME/montflow/workspace.json`, or `$MF_MODE_WORKSPACE_CONFIG`)
- Repo config (git-tracked, project-specific): `mode.workspace` in `.agents/@montflow/config.json`

Repo fields merge over global defaults. Both files support `extends` (built-in presets `herdr-app`, `herdr-tui`, `github`, `linear`, or another JSON file path), per-slot script overrides, and `worktree` (`shell` and `bootstrap`). `workspace open` and `workspace spawn` accept names in the form `<slug>` or `<issue-number>/<slug>`. When neither file exists or a required domain is missing, `mf-mode` exits non-zero and points to `mf-mode-workspace-configuration-setup`. See `mf-mode-workspace-provider` to author custom provider scripts.

With a local `herdr-app.sock`, `workspace open` creates a space through Herdr App. `workspace spawn` launches the agent and kickoff through Herdr Core (`hc`), then names the space after the app adopts the terminal. On Unix, the launcher starts an interactive shell after the agent exits, so shell startup can switch shells safely. With no app socket, Herdr App adopts the space by its `herdr.space` label and derives the display name from the working directory.

`resolve` prints one record per seat. Each ends with `next=`, the one thing to do:

```
$ mf mode roles resolve interrogate-reviewers
role=interrogate-reviewers source=set current=claude-code seat=1 run=native harness=claude-code model=fable effort=high skipped="" next="spawn with your subagent tool on this model and effort"
role=interrogate-reviewers source=set current=claude-code seat=2 run=dispatch harness=codex model=gpt-5.5 effort=high skipped="" next="mf mode dispatch interrogate-reviewers --seat 2 --brief <file>"
role=interrogate-reviewers source=set current=claude-code seat=3 run=dropped harness="" model="" effort="" skipped="pi:google/gemini-4-neon (pi not installed)" next="skip this seat and say so"
```

### The roles file

```json
{
  "version": 1,
  "roles": {
    "bug-fix": [
      [
        { "harness": "claude-code", "model": "opus", "effort": "xhigh" },
        { "harness": "codex", "model": "gpt-5.5", "effort": "high" }
      ]
    ]
  }
}
```

Edit it with `roles set`, never by hand. `verify` fails on unknown roles or
fields, more than one seat outside a panel, and any model or effort its
harness does not take. Nothing resolves from a file with errors.

### Dispatch

`dispatch` resolves the seat itself, so the caller names only the role and the
seat number, never a harness or model. It refuses a `native` or `dropped`
seat and says what to do instead. The worker gets its profile's instructions
(default `mf-mode-generic-worker`) followed by the brief, runs in the
workspace root, and its final report is printed on stdout; the exit code is
the worker's.

| Harness       | Command (`write`)                                                                                         | `--read-only`               |
| ------------- | --------------------------------------------------------------------------------------------------------- | --------------------------- |
| `claude-code` | `claude -p --model M [--effort E] --permission-mode auto` (brief on stdin)                                | `--permission-mode plan`    |
| `codex`       | `codex exec --model M [--config model_reasoning_effort="E"] --sandbox workspace-write -` (brief on stdin) | `--sandbox read-only`       |
| `opencode`    | `opencode run --model M[#E] --auto <brief>`                                                               | `--agent plan`              |
| `pi`          | `pi -p --model M [--thinking E] <brief>`                                                                  | `--tools read,grep,find,ls` |
| `antigravity` | `agy -p <brief> --model M [--effort E] --mode auto`                                                       | `--mode plan`               |

The child gets `MF_MODE_HARNESS=<harness>`, so a lead nested inside a dispatch
resolves from the right harness.

### Which harness you are in

`--harness` wins. Otherwise `MF_MODE_HARNESS`, then the markers each harness
sets for its commands: `CLAUDECODE` (Claude Code), `CODEX_THREAD_ID` and
`CODEX_SANDBOX*` (Codex), `OPENCODE` (OpenCode), `ANTIGRAVITY_AGENT` and
`ANTIGRAVITY_CONVERSATION_ID` (Antigravity). No marker, or markers from two
harnesses, is a refusal that asks for `--harness`: the CLI never guesses.

### Checks

`bun run mf-mode:check` runs `verify` and `doctor --check` on this
checkout. The binary test also scans every `mf-mode` skill, playbook,
principle, profile, the harnesses reference and `PLAYBOOKS.md` for
`mf mode` commands and fails on one this binary does not have.

### Where the files come from

`skills/`, `profiles/`, `principles/` and `playbooks/` are montflow's own and are
edited directly. After changing one, run `bun run generate:payload` here and
`bun run mf-doctor` at the root. See [PLAYBOOKS.md](PLAYBOOKS.md) for every playbook.

## Acknowledgements

mf-mode began as a fork of poteto's
[pstack](https://github.com/cursor/plugins/tree/main/pstack) (Lauren Tan, MIT)
0.15.46, imported and renamed by montflow. The notice is in `LICENSE-pstack`.
