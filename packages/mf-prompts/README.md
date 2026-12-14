![@montflow/prompts: Store prompt templates and run them on any model.](assets/banner.svg)

# @montflow/prompts

`mf prompts` stores prompt templates as JSON under `.agents/@montflow/prompts/`,
checks each one, and renders or runs it on the model you name.

## When to use it

- You paste the same prompt into an agent again and again.
- You want a prompt with a few blanks that you fill in for each run.
- You want a check to reject a template that cannot render.
- You want an agent to run a stored prompt on a chosen model.

## Get started

Install the tool. Setup names tools with `--domains`:

```bash
mf setup --domains prompts
```

List the stored prompts, then ask one what it needs:

```text
$ mf prompts list
name=commit warnings=0
name=commit-plan warnings=0

$ mf prompts inspect commit
variable=scope type=text required=false default="" value="" missing=false
```

`render` prints the text with no agent involved:

```text
$ mf prompts render commit
Execute the approved planning-git-commits plan in plan order, each commit with its grouped files and message.

1. Check for pre-commit hooks. Without hooks, commit every planned commit normally. With hooks, commit all but the last with `--no-verify`, then the last normally so the hooks run once.
…
```

## Reference

Every command, flag, and output field is in the [command reference](CLI.md).

### What the package holds

Effect-first prompt template primitives for OpenCode: the `Prompt` and
`Variable` Schema Classes, a Handlebars engine restricted to a closed grammar,
mechanical file verification, a `mf prompts` command (a binary, and the same
command in the OpenCode host as `/mf-prompts`), and the agent-callable
`prompt_inspect` and `prompt_execute` tools.

```typescript
import { Prompts, PromptExecute } from '@montflow/prompts';
import { Effect } from 'effect';

const program = Effect.gen(function* () {
  const prompt = Prompts.make(
    'review',
    '{{#if scope}}Review {{files}}, limited to {{scope}}.\n{{else}}Review {{files}}.\n{{/if}}',
    'Reviews a set of files.',
  );

  // Look at it first — what does this need?
  yield* Effect.sync(() => console.log(PromptExecute.table(PromptExecute.inspect({ prompt }))));

  // Then resolve a run. `execute` never dispatches; it tells you what is
  // missing, or hands back the rendered text and the model to use.
  const plan = PromptExecute.execute({
    prompt,
    model: 'opencode-go/fast',
    values: { files: 'src/' },
  });
  if (!plan.ok) return yield* Effect.fail(plan.message);
  return plan.text; // "Review src/, limited to src/.\n"
});
```

### Commands

```bash
# The CLI, or the same command via the OpenCode slash command
mf prompts doctor [--check] [--status ok|stale|missing] [--name <glob>] [--names-only]
mf prompts list [--status valid|invalid] [--name <glob>] [--names-only] [--count]
mf prompts inspect <name> [key=value ...]     # one record per variable
mf prompts execute <name> --model p/m [key=value ...]
mf prompts render <name> [key=value ...]      # text only, no agent
mf prompts show | verify | create | modify | delete | help
```

Output and exit codes follow the [output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md).

Inside OpenCode the same command is spelled `/mf-prompts …`. An agent can also
call `prompt_inspect` and `prompt_execute` directly; `prompt_execute` runs
the rendered prompt on a native session.

`execute` runs `doctor` first and refuses when the packaged skills are missing
or stale. An agent must not act on guidance the verifier no longer enforces.
It requires a model (from `--model` or the prompt's own `"model"`) and every
required variable; each refusal names the exact fix.

### Template grammar

Handlebars, restricted so every template is mechanically checkable:

| Construct                               | Meaning                                   |
| --------------------------------------- | ----------------------------------------- |
| `{{name}}`                              | substitute the variable's value           |
| `{{! note }}`                           | comment, not rendered                     |
| `{{#if name}}` / `{{else}}` / `{{/if}}` | branch on whether the value is non-empty  |
| `{{#unless name}}`                      | the inverse                               |
| `{{else if name}}`                      | chained branch                            |
| `{{~ … ~}}`                             | strip surrounding whitespace and newlines |

Rejected by the verifier: `{{#each}}`, `{{#with}}`, helper calls,
subexpressions, dotted paths, data variables, partials. A prompt variable is a
single flat string, so a nested or list-shaped construct has no value to
receive.

Values are **not** HTML-escaped. A prompt is prose for an agent.

### Variables

`variables` is a bijection with the template in first-appearance order. Each
entry is a bare name (required, no default) or an object:

```json
{
  "name": "scope",
  "label": "Scope",
  "description": "What to limit to",
  "type": "text",
  "required": false,
  "default": ""
}
```

A conditional tests the variable's **effective value**: what the user
supplied, or its `default`, or empty. That single rule is what makes
`{{#if scope}}…{{else}}…{{/if}}` the "user gave me a scope, otherwise do X"
pattern.

A variable may also declare visibility with an optional `when` object, a
discriminated union with exactly one form and no other keys:

```json
{ "controller": "isolated", "equals": "yes" }
{ "controller": "flag", "truthy": true }
```

`when.controller` must be declared **earlier** in `variables`. A `select`
controller compares one of its own `options` with `equals`; a `confirm`
controller compares with `truthy: true`. With no `when`, the variable is always
visible; a later controller, a `text`/`textarea` controller, or an unoffered
value is refused by verification. A hidden variable resolves to empty, so its
`{{#if}}` takes `{{else}}`; guard the conditional child (`{{#if origin}}`), never
a controller that has no condition of its own, and omit `default` on a
conditional variable so flipping the controller back cannot surface a stale
prefill.

A controller may itself be conditional. Names stay flat identifiers,
`origin_branch`, not `origin-branch`, and each level is guarded:

```json
{ "name": "isolated", "type": "select", "options": ["yes", "no"],
  "required": true },
{ "name": "origin", "type": "select", "options": ["current", "other"],
  "required": true, "when": { "controller": "isolated", "equals": "yes" } },
{ "name": "origin_branch", "type": "text", "required": true,
  "when": { "controller": "origin", "equals": "other" } },
{ "name": "worktree_name", "type": "text", "required": true,
  "when": { "controller": "isolated", "equals": "yes" } }
```

```handlebars
Isolated:
{{isolated}}.
{{#if origin}}Origin:
  {{origin}}
  {{#if origin_branch}}Branch: {{origin_branch}}{{/if}}
  {{#if worktree_name}}Worktree: {{worktree_name}}{{/if}}{{/if}}
```

`{{#if origin}}` is legal even though `origin` controls `origin_branch`: it has
its own `when`, so it is a conditional child.

### Verification

`Prompts.verifyPromptFile(name, raw)` is pure and reports every problem in one
pass, each with a `Fix:` line, plus the exact `variables` JSON to paste when
coverage is wrong. `Prompts.verifyReport` renders it for an agent;
`/mf-prompts verify <name>` is the command.

```bash
/mf-prompts verify review
```

### Skills

Two skills ship with the package and `doctor` installs them into
`.agents/skills/`, keeping them byte-identical to the package:

- `mf-prompts-create`: authoring, modifying, and verifying a prompt
- `mf-prompts-execute`: inspecting and executing a stored prompt

### Status

Version `1.0.0`, published as `@montflow/prompts`. Bun and a local-path
OpenCode install load the `.ts` files directly through the `bun` export
condition. `build` bundles `dist/`, which the `import` and `default`
conditions load. Run `bun install` from the
repo root for dependencies, then `turbo` `test` and `ts:check` cover this
package like the rest.
