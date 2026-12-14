![@montflow/principles: The engineering principles agents read and cite.](assets/banner.svg)

# @montflow/principles

`mf principles` lists, reads, and verifies the principles in
`.agents/@montflow/principles/`. A principle is a short rule an agent reads
before it applies it, and names in its reply. You change one, or add your own,
in an extension your repository commits.

## When to use it

- You want an agent to read the exact rule before it makes a call.
- You want to change a shipped principle for your repository only.
- You want to add a principle that only your team follows.
- You want a check that fails when a principle file is malformed.

## Get started

Install the tool. Setup names tools with `--domains`. The tool includes
`mode`, which ships the principles:

```bash
mf setup --domains principles
```

Find a principle, read it, and verify it. `verify` prints one row per finding,
so a passing principle prints `0 rows`:

```text
$ mf principles list --name 'attack-*' --fields name,source
name=attack-the-premise source=shipped

$ mf principles show attack-the-premise
# Attack the Premise

When two or more fixes that share one premise have failed the same gate, suspect the premise, not the fixes.
…
Do not start the next fix before the premise is written down and tested.

$ mf principles verify attack-the-premise --human
LEVEL  NAME  FIELD  MESSAGE
-----  ----  -----  -------
0 rows
```

## Reference

Every command, flag, and output field is in the [command reference](CLI.md).
The [mf-mode README](../mf-mode/README.md#principles-and-playbooks) shows how
mf-mode uses principles.

### Store

```text
.agents/@montflow/principles/<name>/PRINCIPLE.md
.agents/@montflow/principles/extensions/<name>/PRINCIPLE.md
```

The `mode` package ships 23 principles, and `mf mode doctor` installs them in
the first path. The installed copies are git-ignored. A locally edited shipped
file is `stale`, and `doctor` overwrites it. A principle the package does not
ship is user data and is never touched.

Agents read principles only through `mf principles show <a,b>`, never by path.
`show` resolves the extension first, so a repository can change what agents
read without editing the shipped copies.

### Format

A principle is a short conditional rule ("Apply when debugging. Fix the
fault, not where it surfaced."). It has frontmatter `name` (kebab-case, equal
to the directory) and `description` (opens with `Apply when`, `Apply before`
or `Apply to`), one `# Title`, and a body. A body over 60 lines is a warning.

### Extensions

The extension store, `.agents/@montflow/principles/extensions/`, belongs to
your repository. Commit it. `doctor` never writes, repairs, or deletes anything
there, and the generated `.gitignore` block never ignores it.

Write an extension with the CLI. Each command verifies the document first and
writes nothing on an error. Each prints the saved entry as `list` does.

```bash
mf principles create <name> --description 'Apply when …' --body '<markdown>' [--extends <shipped>]
mf principles modify <name> [--description <text>] [--body <markdown>] [--extends <shipped>]
```

- `create` refuses a name the extension store already holds.
- `modify` replaces the fields you pass and keeps the rest. It refuses a name
  with no extension. The same values again leave the file unchanged.
- `--body` is the Markdown after the frontmatter: one `# Title`, then the
  rule. With `--extends`, it holds only the lines appended under
  `## Local additions`. Write `--body=<markdown>` when the text starts with `-`.
- `--extends=` with an empty value drops the field.

An extension applies in one of three modes. `list` prints it in the `mode`
field:

| Mode       | When                                           | What `show <name>` prints                                                       |
| ---------- | ---------------------------------------------- | ------------------------------------------------------------------------------- |
| `adds`     | No `extends`, and no shipped entry of the name | The extension alone.                                                            |
| `replaces` | No `extends`, and a shipped entry of the name  | The extension alone, in place of the shipped entry.                             |
| `extends`  | `extends: <shipped>`                           | The shipped entry, with the extension body appended under `## Local additions`. |

`verify` holds each extension to the same `PRINCIPLE.md` standard, checked on
what `show` prints. It also checks that `extends` names a shipped entry.

### Commands

```bash
mf principles <a,b>                                   # same as show <a,b>
mf principles list [--source shipped|extension] [--name <glob>] [--names-only]
mf principles show <a,b> [--section <heading>]        # body only, frontmatter stripped
mf principles verify [<name>] [--all]
mf principles create <name> --description <text> --body <markdown> [--extends <shipped>]
mf principles modify <name> [--description <text>] [--body <markdown>] [--extends <shipped>]
```

Every command takes `--dir <root>`, the workspace root, which defaults to the
working directory. `list`, `verify`, `create`, and `modify` also take the global
`--human`, `--verbose`, `--json`, `--fields`, and `--count`. `show` prints raw
Markdown and ignores them. `--section` prints one heading section of a single
principle.

`list` prints `name`, `source` (`shipped` or `extension`), `mode`, `extends`,
and `description`. `--verbose` adds `path`. `verify` prints one
`level name field message` row per error or warning, and passing entries print
nothing.

Exit codes: `0` ok, `1` an error in `verify`, `2` usage error. Output follows
the [output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md).
