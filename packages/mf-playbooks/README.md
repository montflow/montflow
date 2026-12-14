![@montflow/playbooks: Step-by-step procedures agents follow for each kind of task.](assets/banner.svg)

# @montflow/playbooks

`mf playbooks` lists, reads, and verifies the playbooks in
`.agents/@montflow/playbooks/`. A playbook is the step list an agent follows
for one kind of task, such as a bug fix or a feature. You change one, or add
your own, in an extension your repository commits.

## When to use it

- You want an agent to follow the same steps every time it fixes a bug or builds a feature.
- You want to add a step for your repository, such as an end-to-end run before a PR.
- You want an agent to load every skill, principle, and trait a task needs before it starts.
- You want a check that fails when a playbook names a skill or principle that does not exist.

## Get started

Install the tool. Setup names tools with `--domains`. The tool includes
`mode`, which ships the playbooks:

```bash
mf setup --domains playbooks
```

Find a playbook, then read it. `show` ends with a footer that lists everything
the agent needs in context, each with the command that loads it:

```text
$ mf playbooks list --name 'bug-*' --fields name,source
name=bug-fix source=shipped

$ mf playbooks show bug-fix
…
---
Make sure you have in context:
- principles: sequence-verifiable-units
  Run: mf principles sequence-verifiable-units
- skills: mf-mode-architect, mf-mode-interrogate, mf-mode-why, mf-mode-deslop
  Run: mf skills show mf-mode-architect
  Run: mf skills show mf-mode-interrogate
  Run: mf skills show mf-mode-why
  Run: mf skills show mf-mode-deslop
- playbooks: issue-intake, opening-a-pr
  Run: mf playbooks issue-intake,opening-a-pr
```

## Reference

Every command, flag, and output field is in the [command reference](CLI.md).
[PLAYBOOKS.md](../mf-mode/PLAYBOOKS.md) indexes every shipped playbook, and the
[mf-mode README](../mf-mode/README.md#principles-and-playbooks) shows how
mf-mode uses them.

### Store

```text
.agents/@montflow/playbooks/<name>/PLAYBOOK.md
.agents/@montflow/playbooks/extensions/<name>/PLAYBOOK.md
```

The `mode` package ships 26 playbooks, and `mf mode doctor` installs them in
the first path. The installed copies are git-ignored. A locally edited shipped
file is `stale`, and `doctor` overwrites it. A playbook the package does not
ship is user data and is never touched.

Agents read playbooks only through `mf playbooks show <a,b>`, never by path.
`show` resolves the extension first, so a repository can change what agents
read without editing the shipped copies.

### Format

A playbook is a procedure run end to end. Its frontmatter holds `name` (equal
to the directory), `description`, and an optional `kind`: `primitive`,
`execution`, or `entry`. It can also hold four reference lists:

| Field        | Names                                 | Must exist at                                      |
| ------------ | ------------------------------------- | -------------------------------------------------- |
| `skills`     | Skills the playbook loads             | `.agents/skills/<name>/SKILL.md`                   |
| `principles` | Principles the playbook applies       | `.agents/@montflow/principles/<name>/PRINCIPLE.md` |
| `traits`     | Repository traits the playbook checks | `.agents/traits/<name>.md`                         |
| `playbooks`  | Other playbooks this one runs         | `.agents/@montflow/playbooks/<name>/PLAYBOOK.md`   |

The body is one `# Title`, a framing paragraph, the steps, and an optional
non-empty `## Reply` section that names what the final reply must contain.

Traits are optional. Mode reads them only when the `traits` tool is
installed. The [traits README](../mf-traits/README.md#reference-a-trait-in-a-playbook)
explains how.

### Reading a playbook

`mf playbooks show <a,b>` prints each playbook without its frontmatter. One
footer follows for the whole tree. It lists the principles, traits, and skills
from every node, every descendant playbook, and any cycle warning.

- `--deep` also prints every descendant playbook body after the playbook that
  brings it in.
- `--skip <a,b>` leaves those descendant bodies out. It works only with
  `--deep`, and the footer marks them skipped.
- `--section <heading>` prints one heading section of a single playbook.

`show` prints raw Markdown and ignores `--json`, `--fields`, and `--count`.

### Extensions

The extension store, `.agents/@montflow/playbooks/extensions/`, belongs to your
repository. Commit it. `doctor` never writes, repairs, or deletes anything
there, and the generated `.gitignore` block never ignores it.

Write an extension with the CLI. Each command verifies the document first and
writes nothing on an error. Each prints the saved entry as `list` does.

```bash
mf playbooks create <name> --description <text> --body '<markdown>' [--kind <kind>] [--extends <shipped>] [--skills <a,b>] [--principles <a,b>] [--traits <a,b>] [--playbooks <a,b>]
mf playbooks modify <name> [--description <text>] [--body <markdown>] [--kind <kind>] [--extends <shipped>] [--skills <a,b>] [--principles <a,b>] [--traits <a,b>] [--playbooks <a,b>]
```

- `create` refuses a name the extension store already holds.
- `modify` replaces the fields you pass and keeps the rest. It refuses a name
  with no extension. The same values again leave the file unchanged.
- `--body` is the Markdown after the frontmatter: one `# Title`, then the
  steps. With `--extends`, it holds only the lines appended under
  `## Local additions`. Write `--body=<markdown>` when the text starts with `-`.
- An empty value clears a field: `--kind=` and `--extends=` drop it, and
  `--skills=` clears the list.

| Extension frontmatter | What `show <name>` prints                                                                                                                         |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| no `extends`          | The extension alone. It replaces the shipped entry of the same name (`source=extension replaces=<name>`), or adds a new one (`source=extension`). |
| `extends: <shipped>`  | The shipped entry, its reference lists unioned with the extension's, and the extension body appended under `## Local additions`.                  |

### Verification

`mf playbooks verify [<name>] [--all]` checks every playbook, shipped and
extension. It checks `kind`, cycles in the `playbooks:` graph, and that every
reference resolves. It prints one `level name field message` row per finding.
Warnings do not fail it. Any error exits `1`. A usage error exits `2`.

### Commands

```bash
mf playbooks [<a,b>]                                  # show <a,b>; with no names, the same as list
mf playbooks list [--source shipped|extension] [--name <glob>] [--names-only]
mf playbooks show <a,b> [--section <heading>] [--deep] [--skip <a,b>]
mf playbooks verify [<name>] [--all]
mf playbooks create <name> --description <text> --body <markdown> [--extends <shipped>]
mf playbooks modify <name> [--description <text>] [--body <markdown>] [--extends <shipped>]
```

Every command takes `--dir <root>`, the workspace root, which defaults to the
working directory. `list` prints `name`, `description`, and `source`, and
`--verbose` adds `path`. Output follows the
[output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md).
