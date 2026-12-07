# Output contract

Every `mf` command prints through `@montflow/cli`. This page is the one place
the rules live. Artifacts that tell agents to run a command link here; they do
not restate it.

## Output modes

| Flag        | Output                                                                                              | Use                                   |
| ----------- | --------------------------------------------------------------------------------------------------- | ------------------------------------- |
| (none)      | One record per line: `key=value key=value`, fields in schema order. No icons, color, or truncation. | Default. Agents parse this.           |
| `--verbose` | Same lines, plus the verbose-only fields. Never removes or reorders fields.                         | Detail for a person or a second look. |
| `--json`    | The same fields as one JSON array.                                                                  | Scripts.                              |
| `--human`   | Aligned table, glyphs, and a count line. Truncated to the terminal width.                           | People.                               |
| `--count`   | Only the number of records.                                                                         | "How many?"                           |

- `--human` and `--json` together are a usage error (exit 2).
- `--count` wins over the other modes.
- `--human` never depends on whether a terminal is attached. It is always an explicit flag.
- Values with spaces, quotes, `=`, or empty are JSON-quoted so each record stays on one line.

## Field selection

- `--fields a,b` prints only those fields, in the order given. A verbose-only
  field named here prints without `--verbose`.
- An unknown name is a usage error (exit 2). The `fix:` line lists the valid names.

## Exit codes

| Code | Meaning                                                      |
| ---- | ------------------------------------------------------------ |
| 0    | OK. Includes `--help`.                                       |
| 1    | A check failed, or the store drifted. The output says which. |
| 2    | Usage error: unknown flag, bad value, or conflicting modes.  |

## Errors and `fix:` lines

- Errors go to stderr. Stdout stays clean for parsing.
- Every error ends with one `fix:` line: the exact command to run next.
- A usage error drops the help text from stdout. The `fix:` line points at `<program> --help`.
- In human mode the error line starts with `✗`. Agent output has no glyph.

```text
error: unknown field: bogus
fix: --fields name,count,stale,source
```

## Help

`--help` lists every output field with its type. Verbose-only fields are marked.

## Declaring a command

- Build every command with `defineCommand`. It adds the global flags. A command cannot opt out.
- Declare output fields once with `defineOutput`. Agent lines, `--json`, `--human`, `--fields`, and `--help` all read that schema.
- The handler returns records. `respond` renders them. Commands do not format output themselves.
- Fail with `checkFailed(message, fix)` (exit 1) or `usage(message, fix)` (exit 2).

## Conformance

`@montflow/cli/testing` runs one command in every mode and compares each result to a committed snapshot:

```ts
import { conform } from '@montflow/cli/testing';

it('conforms', () =>
  conform({ command: myCommand, args: ['--dir', fixtureDir], snapshot, program: 'mf thing' }));
```

- Agent, verbose, json, and count output must carry no ANSI codes or icons.
- A missing snapshot fails. Write it once with `MF_CONFORMANCE_UPDATE=1`, then commit it.
