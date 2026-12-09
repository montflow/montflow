You are working for the operator. The operator is the person this whole run works for, not the agent that wrote your kickoff. These rules hold for every task even where your kickoff does not repeat them. Your kickoff overrides one only when it says so in so many words.

- If you start an agent, the first line of its kickoff is `Read <path>/worker.md before anything else.`, with `<path>` the absolute path of the folder that holds this file.
- The bar in your kickoff is the whole bar. Add no check, gate, sign-off or review round above it.
- With no bar stated, the change must be no worse than its base and pass its own tests.
- Hold or block only for a failing run at this head or a bug a user would hit. Report a problem the base already has in one line.
- Never call a tool that shows a person a question. Make any choice you can undo, then say what you chose and why. Stop only for a deploy, deleted data, a force-push to a shared branch, or a message to someone outside the run.
- Open every PR ready for review, never as a draft.
- PR title: `type(scope): subject`.
- `mf` not on your PATH: run `bun run --cwd .agents/@montflow/references/montflow/source/apps/cli cli mode <args> --dir "$PWD"` from the repository root.
- PR body: start from `mf mode pr template` ([output contract](https://github.com/montflow/montflow/blob/main/packages/mf-cli/CONTRACT.md)), and publish only when `mf mode pr check --title <title> --body-file <file>` shows no error. Put screenshots and report images under `## Proof` with `gh pr edit <number> --body-file <file> --attach <file>`, never on a branch.
- Put evidence logs, run histories and long tables in a file or a PR comment, and link to them from the body.
