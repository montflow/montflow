![@montflow/wiki: Check wiki pages for broken links and missing indexes.](assets/banner.svg)

# @montflow/wiki

Mechanically verify wiki pages. `mf wiki verify` checks the root `wiki/` directory and every `packages/*/wiki/` directory.

## When to use it

- Your repository keeps a `wiki/` directory, and you want CI to catch a broken link.
- You want every wiki page listed in its `index.md`.
- You want to keep planning notes, roadmaps, and decision logs out of the wiki.
- Each package keeps its own wiki under `packages/<name>/wiki/`.

## Get started

Install the tool. Setup names tools with `--domains`:

```bash
mf setup --domains wiki
```

Verify every wiki in the repository. A clean run prints `0 rows` and exits `0`:

```text
$ mf wiki verify --human
FILE  CHECK  MESSAGE
----  -----  -------
0 rows
```

## Reference

Every command, flag, and output field is in the [command reference](CLI.md).

### Run it

```bash
mf wiki verify            # from a repo root
mf wiki verify --dir <root>
bun run mf-wiki:check     # the repo's own wiki, also part of mf-check
```

Read-only. Nothing is written or repaired. Exit code is non-zero on any finding. Each finding is one row with its file, its check, and what is wrong.

### Discovery

A wiki is either:

- `wiki/` at the repo root, or
- `packages/<name>/wiki/` for each package that has one.

Only `*.md` files directly in a wiki directory are pages. Subdirectories are not scanned.

### Checks

| Check                | Finding says                                              | Passes when                                                                           |
| -------------------- | --------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `index`              | `wiki has no index.md`                                    | The wiki directory holds an `index.md`.                                               |
| `index-links`        | `does not link to <page>`                                 | `index.md` links every other page in its wiki.                                        |
| `relative-links`     | `line N: broken link "<target>"`                          | Every relative link resolves to an existing file, relative to the page that holds it. |
| `forbidden-sections` | `forbidden heading "<text>"` or `forbidden planning note` | No forbidden heading or planning note appears.                                        |

#### 1. `index`

Every wiki needs `index.md`. A wiki without one is a finding, and the finding names `<dir>/index.md`.

#### 2. `index-links`

`index.md` must link every other `*.md` page in the same directory. A link counts when it resolves to that page's path, so `./a.md` and `a.md` both count. A `#fragment` is ignored for this check. A link inside a fenced code block does not count.

#### 3. `relative-links`

Every relative link in a page must point at an existing file or directory.

- Relative links resolve from the directory of the page that holds them.
- A leading `/` resolves from the repo root.
- A `#fragment` is stripped before the check.
- Skipped, never checked: `http:`, `https:`, `mailto:`, and pure `#anchor` links.
- Links inside fenced code blocks are ignored.
- A link inside inline code (`` `[x](y)` ``) is ignored.

#### 4. `forbidden-sections`

The forbidden list follows the `contributing-to-wiki` skill, section 3. Matching is case-insensitive.

Forbidden headings (the whole heading text must match):

- `Decisions`, `Decision`, or `Decision log`
- `Roadmap`
- `Next steps`
- `Work remaining`
- `Author` or `Authors`
- `Changelog`
- `Asking the reviewer`
- `To be addressed`

Forbidden prose note (matched anywhere outside a code fence):

- `This page will be updated`

Headings inside fenced code blocks are examples, not sections, and are ignored. `packages/mf-skills/wiki/format.md` relies on this.

### Source

- `src/modules/markdown` reads pages: fenced code is dropped, headings and links are extracted.
- `src/modules/index-links`, `src/modules/relative-links`, `src/modules/forbidden-sections` each run one check.
- `src/modules/wiki` finds the wikis and runs every check over them.
- `src/apps/cli` is the `mf wiki` command.

### Out of scope

No auto-fix. No prose review. No Mermaid validation.
