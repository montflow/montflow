---
name: session-pickup
kind: entry
description: "Rebuild working context before work starts or resumes: take over a prior agent's in-flight run, or recall the user's own recent work on a topic, then hand back a current-state brief."
skills:
  - mf-mode-automate-me
  - mf-mode-unslop
principles:
  - guard-the-context-window
  - prove-it-works
---

# Session pickup

**You own the resume point. Rebuild the state from the record, don't redo the work.**

Two subjects start here. A pickup takes over a prior agent's run: its trail is authoritative input. A recall rebuilds the user's own recent context across their chats and the shared record (user reports, prior fixes, incidents) before they start or resume work. Keep both tight and on-topic. Read only what the in-scope threads need, then stop.

Transcripts live where your harness keeps them. The harnesses reference of the **mf-mode** skill names the folder and its naming rule for each harness. Read only this workspace's transcripts. Never glob across other workspaces' transcript folders, which reads private chats from unrelated projects. Every line is one chat message.

1. Classify, then route. Turning habits into a durable skill is the **mf-mode-automate-me** skill. A human-readable summary of your work is a different task. If the user or the prior agent already gave you a full state capsule (paths, branch, the change), use it and skip the mining.
2. Lock the scope before searching. For a pickup, the scope is the prior trail: a local transcript, a cloud-agent URL, or a pushed branch. For a recall, pin the window ("recent" is a real range, default the last 7 days), the topic if named, and the workspace (default the active one). State the scope back. Never quietly turn "all" into "recent N".
3. Read the trail. For a pickup, read the metadata overview and last messages first, then scan back for the decision points. For a recall, fan out across your chat history: spawn parallel subagents on a fast, cheap model, each taking a slice of the corpus. Tell every subagent to order candidates by real modification time (`ls -t`) and never by UUID name, grep the topic first and then read only the matching chats and only their relevant regions, and skip the current chat plus obvious noise (subagent, eval, and test chats). Each returns the same schema, one block per chat: topic, the user's goal, decisions, open threads, struggles and corrections, and artifacts (PRs, tickets, branches), each citing the chat UUID. For one or two chats, skip the fan-out and search directly. Parse long transcripts in subagents and keep only the reduced timeline in the main thread (the **guard-the-context-window** principle). Pick each subagent's reasoning level for the job, per the Subagents section of the **mf-mode** skill.
4. Sweep the shared record whenever the topic names a feature, file, subsystem, area, or bug. This is the default, not a judgment call, and "my work on X" does not exempt it. Spawn one investigator subagent per source (source control, the issue tracker, chat and issue channels, long-form docs, error tracking), in agent mode because readonly strips MCP access, and ask each "what's the current state, what's been tried and didn't hold, and what are users still reporting". Run them in parallel with the trail reading. Null results are findings. Skip an unavailable MCP and say so. Skip this step only for pure activity recall with no named target ("what did I do this week"), where your own history and live state are the entire answer.
5. Reconstruct operational state and verify it live. Take the branches, worktrees, PRs, and tickets the trail and the sweep surfaced and check them with `git` (`git log`, `git diff` against the base) and `gh`. When the answer hinges on what an agent actually did (the tools it ran, files it read, errors it hit), read the full transcript, not just a trimmed local copy. The prior trail is authoritative input. Resist the bias to re-derive it.
6. Diff done vs pending and name the resume point. Do not re-run the prior repro or redo completed work. A "let me verify from scratch" pass treats an authoritative trail as untrustworthy.
7. Write the brief to the output contract below, through the **mf-mode-unslop** skill. Cite chat findings by UUID and shared-record findings by their source (PR #, ticket ID, chat permalink, error-tracker issue), and sanitize private context before any public output.
8. For a pickup, route the remaining work to the matching playbook and pick the verdict: continue the execution, ship a finished recommendation, ratify or override a prior conclusion, or postmortem a failed run. Verify the inherited claims against the original goal on the real artifact (the **prove-it-works** principle). A passing prior self-report is not the proof. The routed playbook owns the rest.

## Output contract

Lead with the capsule, then the thread status, then the problems, then the next move. Deeper detail goes below or gets cut.

- **Capsule.** At most 5 bullets. What this work is and where it stands overall.
- **Threads.** One line each, prefixed with exactly one status tag: `[merged #N]`, `[open PR #N]`, `[in flight <branch>]`, `[verified, uncommitted]`, `[reverted #N]`, or `[planned, not started]`. A thread with no tag is not done yet, so tag it.
- **Problems.** At most 5, the recurring ones. Include the symptoms users keep reporting and any fix that shipped and was reverted, so the next attempt starts where the last one failed.
- **Next move.** The single most useful next action, concrete. For a pickup, the resume point and the routed playbook.

An adjacent feature or ticket stays out unless it blocks this one. When the capsule and thread lines outgrow a screen, cut detail before you cut threads.

## Reply

the brief, to the output contract above. For a pickup, also what you inherited vs redid (ideally nothing redone).
