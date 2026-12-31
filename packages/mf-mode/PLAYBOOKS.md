# Playbooks

A playbook is a step list for one kind of task. The agent running `/mf-mode <task>` matches the task to a playbook, copies its steps into its todo list, and works them in order. There are 28 playbooks across three layers (`entry`, `execution`, and `primitive`). Each lives at `packages/mf-mode/playbooks/<name>/PLAYBOOK.md` and is installed into `.agents/@montflow/playbooks/` by `mf mode doctor`.

```bash
mf playbooks list --fields name,description    # every playbook, one line each
mf playbooks show <name>                       # the full steps (or batch: mf playbooks show a,b)
mf playbooks show <name> --deep                # plus every descendant playbook's body
mf playbooks verify --all                      # shape and references check
```

Output follows the [output contract](https://github.com/montflow/montflow/blob/main/apps/cli/CONTRACT.md). A sample of `playbooks`, with its exit codes:

```text
$ mf playbooks list --name bug-fix --fields name,source
name=bug-fix source=shipped
```

`playbooks show` prints the Markdown steps and ignores `--fields`. Its footer covers the whole tree: every descendant playbook by name, and the skills and principles unioned across it, each with a `Run:` command. `--deep` appends the descendant bodies, and `--skip <a,b>` leaves out playbooks already in context. `verify` prints one row per finding. Warnings do not fail it. Any error exits `1`. A usage error exits `2`.

## Index

### Layer 3: Entry (`kind: entry`)

| Playbook                          | Use it when                                                                                                                      |
| --------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| [dispatch-work](#dispatch-work)   | Intake an issue, create and surface a clean worktree, and launch a fresh orchestrator session for any work type                  |
| [handoff](#handoff)               | Package the current session's goal, findings, decisions, and branch context into a crisp brief and dispatch a fresh worktree run |
| [session-pickup](#session-pickup) | Rebuild working context before work starts or resumes: take over a prior agent's run, or recall the user's own recent work       |

### Layer 2: Execution (`kind: execution`)

#### Change code

| Playbook                                | Use it when                                                      |
| --------------------------------------- | ---------------------------------------------------------------- |
| [feature](#feature)                     | New or changed behavior, built from a named data shape           |
| [bug-fix](#bug-fix)                     | Reproduce a defect, root-cause it, and fix with runtime evidence |
| [refactoring](#refactoring)             | A behavior-preserving change to structure or shape               |
| [perf-issue](#perf-issue)               | Trace a measured slowness and improve it against a baseline      |
| [visual-parity](#visual-parity)         | Pixel-exact ui equivalence between two implementations           |
| [authoring-a-skill](#authoring-a-skill) | Writing or editing a SKILL.md                                    |

#### Understand before changing

| Playbook                                | Use it when                                                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| [investigation](#investigation)         | A read-only question. how does x work, why was y built this way, are we sure                                       |
| [prototype](#prototype)                 | A throwaway sketch to make a design or behavioral decision cheaply, or to settle an empirical fork by observing it |
| [runtime-forensics](#runtime-forensics) | Diagnose a live symptom (leak, idle-cpu spin, glitch) from instrumentation                                         |
| [trace-forensics](#trace-forensics)     | Diagnose a captured profiling artifact (cpuprofile, trace, spindump, heap snapshot)                                |

#### Research

| Playbook                          | Use it when                                                                                         |
| --------------------------------- | --------------------------------------------------------------------------------------------------- |
| [light-research](#light-research) | Quick, less rigorous research with fewer groups and at most one follow-up round                     |
| [deep-research](#deep-research)   | Long-running, thorough research with iterative contradiction and gap loops and optional experiments |

#### Plan, measure, experiment

| Playbook                              | Use it when                                                                                                                                        |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| [multi-phase-plan](#multi-phase-plan) | Work that spans phases or stacked PRs                                                                                                              |
| [hillclimb](#hillclimb)               | Sustained, scientific improvement of one metric against a target, looping hypotheses with before/after measurement and one commit per accepted win |
| [eval](#eval)                         | Test how a skill or prompt change affects agent behavior, blinded                                                                                  |

#### Run long or unattended

| Playbook                          | Use it when                                                                                                                                            |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [autonomous-run](#autonomous-run) | Drive a long task to completion without stopping                                                                                                       |
| [figure-it-out](#figure-it-out)   | Design an auditable playbook when no narrower one fits: a large migration, an ambitious multi-part change, or work a human reviews after stepping away |

#### Get a PR merged

| Playbook                            | Use it when                                                                                                                                        |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| [babysit](#babysit)                 | Drive a pr or a stack to merge-ready: conflicts, review threads, ci                                                                                |
| [shipping](#shipping)               | Independently verify a green stack, then land the contiguous verified run bottom-up through github by default or origin when available             |
| [autopilot-full](#autopilot-full)   | Run independent prs to merged with one owner per pr. a swarm verifies each code-ready head, and every later change to the patch gets a fresh check |
| [autopilot-stack](#autopilot-stack) | Autopilot-full without the merge. build and verify prs for the operator to review and land, stacking a pr only on a pr it builds on                |

### Layer 1: Primitives (`kind: primitive`)

| Playbook                              | Use it when                                                                                                                                                      |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [issue-intake](#issue-intake)         | Inspect or create a tracking issue via `mf mode issue view` or `mf mode issue create`, and classify the target execution playbook                                |
| [worktree-setup](#worktree-setup)     | Create a clean git worktree and branch off trunk, bootstrap dependencies, and surface it via `mf mode workspace open`                                            |
| [opening-a-pr](#opening-a-pr)         | Open a ready pr from small ordered commits with a conventional commits title and a body that passes mf mode pr check. invoked at the end of every other playbook |
| [worktree-cleanup](#worktree-cleanup) | Clean up a merged run and close its surfaced workspace, or reclaim disk from unused worktrees and stale simulators                                               |

## Picking one

```mermaid
flowchart TD
    task(["A task arrives"]) --> q1{"Only a question,<br/>nothing to change?"}
    q1 -- yes --> inv["investigation"]
    q1 -- no --> q2{"Handing off, resuming,<br/>or dispatching a fresh session?"}
    q2 -- "handoff current context" --> hand["handoff"]
    q2 -- "launch fresh worktree" --> disp["dispatch-work"]
    q2 -- "resume or recall prior work" --> pick["session-pickup"]
    q2 -- no --> q3{"What is the work?"}
    q3 -- "a defect" --> bug["bug-fix"]
    q3 -- "new behavior" --> feat["feature"]
    q3 -- "same behavior, new shape" --> ref["refactoring"]
    q3 -- "something is slow" --> perf["perf-issue"]
    q3 -- "a metric to push" --> hill["hillclimb"]
    q3 -- "a design to decide" --> proto["prototype"]
    q3 -- "a research topic" --> research["light-research / deep-research"]
    q3 -- "a PR to land" --> land["babysit / shipping / autopilot"]
    q3 -- "none fit, or large" --> fig["figure-it-out"]
```

Almost every playbook that changes code starts with [issue-intake](#issue-intake) and ends with [opening-a-pr](#opening-a-pr).

## How they connect

A solid arrow means the playbook's frontmatter lists the other under `playbooks:`. `mf playbooks verify` fails if a listed name does not exist.

```mermaid
flowchart LR
    handoff["handoff"] --> dispatch_work["dispatch-work"]
    dispatch_work --> issue_intake["issue-intake"]
    dispatch_work --> worktree_setup["worktree-setup"]
    authoring_a_skill["authoring-a-skill"] --> opening_a_pr["opening-a-pr"]
    bug_fix["bug-fix"] --> issue_intake
    bug_fix --> opening_a_pr
    feature["feature"] --> issue_intake
    feature --> opening_a_pr
    hillclimb["hillclimb"] --> issue_intake
    hillclimb --> opening_a_pr
    perf_issue["perf-issue"] --> issue_intake
    perf_issue --> opening_a_pr
    prototype["prototype"] --> feature
    refactoring["refactoring"] --> issue_intake
    refactoring --> opening_a_pr
    refactoring --> figure_it_out["figure-it-out"]
    multi_phase_plan["multi-phase-plan"] --> prototype
    trace_forensics["trace-forensics"] --> runtime_forensics["runtime-forensics"]
    visual_parity["visual-parity"] --> issue_intake
    visual_parity --> opening_a_pr
    autopilot_full["autopilot-full"] --> opening_a_pr
    autopilot_full --> babysit["babysit"]
    autopilot_full --> shipping["shipping"]
    autopilot_stack["autopilot-stack"] -. "runs, minus the merge" .-> autopilot_full
    autopilot_stack --> opening_a_pr
```

## Getting a change merged

Four playbooks form a pipeline, from one PR to a whole queue.

```mermaid
flowchart LR
    open["opening-a-pr<br/>small commits, briefing body"] --> baby["babysit<br/>conflicts, threads, CI"]
    baby --> ship["shipping<br/>independent verdicts, land bottom-up"]
    ship --> merged(["merged"])
    full["autopilot-full<br/>one owner per PR + swarm verification"] -. "drives the whole pipeline" .-> merged
    stack["autopilot-stack<br/>same, stops at verified"] -. "hands PRs to the operator" .-> open
```

## A representative flow: bug-fix

```mermaid
flowchart TD
    a["Reproduce it yourself on the real surface"] --> b["Binary-search the cause with runtime evidence"]
    b --> c{"Crosses a function<br/>boundary?"}
    c -- yes --> arch["mf-mode-architect"]
    c -- no --> d
    arch --> d["Delegate the fix on the bug-fix role"]
    d --> e["Verify on the same surface"]
    e --> f["Failing repro committed before the fix"]
    f --> g["opening-a-pr"]
```

## The playbooks

### dispatch-work

**Launching a fresh orchestrator session for any work type.** _You own the launch._

Run [issue-intake](#issue-intake) to bind the tracking issue and classify the target execution playbook → run [worktree-setup](#worktree-setup) to create and surface a clean worktree → spawn a fresh session via `mf mode workspace spawn` with a kickoff that loads `/mf-mode`, binds to the issue, and runs `mf playbooks show <target-playbook>`.

Uses: playbook [issue-intake](#issue-intake), playbook [worktree-setup](#worktree-setup).

Reply must contain: the issue id and URL, the target execution playbook, the worktree path and branch, and the spawned workspace id or command confirmation.

### handoff

**Passing active session context to a fresh worktree session (`/mf-mode handoff`).** _You own a clean baton pass._

Distill the session's goal, verified findings, decisions, and next step into a crisp brief → commit a clean checkpoint on a named branch if uncommitted edits should travel → run [dispatch-work](#dispatch-work) with the handoff brief in the kickoff prompt.

Uses: playbook [dispatch-work](#dispatch-work).

Reply must contain: the handoff brief summary, any checkpoint branch and SHA, the tracking issue id, the new worktree path and branch, and the spawned session confirmation.

### session-pickup

**Rebuilding working context before work starts or resumes (`/mf-mode-recall`).** _You own the resume point. Rebuild the state from the record, don't redo the work._

Classify and route → lock the scope (the prior trail for a pickup, a time window, topic and workspace for a recall) → read the trail, fanning out across chat history for a recall → sweep the shared record (source control, issue tracker, chat, docs, error tracking) whenever a topic is named → verify against live `git` and `gh` state → diff done vs pending → write the brief → for a pickup, route the rest to the matching playbook.

The prior trail is authoritative input, not something to re-derive.

Uses: skill `mf-mode-automate-me`, skill `mf-mode-unslop`, principle `guard-the-context-window`, principle `prove-it-works`.

Reply must contain: the brief (capsule, threads, problems, next move). For a pickup, also what you inherited vs redid.

### feature

**New or changed behavior.** _You own the design. Plan, review, verify._

Run [issue-intake](#issue-intake) (unless already handed a linked issue) → trace the subsystem → `mf-mode-architect` names the data shape → write the throughput checkpoint → delegate the code to a subagent on the `feature` role → verify on the real surface → rebase into small ordered commits → `mf-mode-interrogate` if the design is contested → Opening a PR.

Nothing is built before the data shape is named. A fork you can settle by running something goes to `prototype` instead of a question.

Uses: skill `mf-mode-architect`, skill `mf-mode-arena`, skill `mf-mode-interrogate`, principle `model-the-domain`, principle `sequence-verifiable-units`, principle `separate-before-serializing-shared-state`, playbook [issue-intake](#issue-intake), playbook [opening-a-pr](#opening-a-pr).

Reply must contain: what you built, what you chose and why, the throughput checkpoint, open decisions. Tables for design alternatives.

### bug-fix

**A defect to reproduce, root-cause and fix.** _You own this task. Plan, review, verify._

Run [issue-intake](#issue-intake) (unless already handed a linked issue) → reproduce it yourself on the matching surface → binary-search the cause with runtime evidence → plan the fix (`mf-mode-architect` if it crosses a function boundary) → delegate on the `bug-fix` role → verify on the same surface → stage the failing repro before the fix, test first when the bug has a cheap local test (the playbook's **Failing test first** section, also reached by `/mf-mode-tdd`) → Opening a PR.

Every shipped line traces to runtime evidence. A change that "might help" is a hypothesis, not a fix.

Uses: skill `mf-mode-architect`, skill `mf-mode-interrogate`, skill `mf-mode-why`, principle `sequence-verifiable-units`, playbook [issue-intake](#issue-intake), playbook [opening-a-pr](#opening-a-pr).

Reply must contain: what was broken, root cause, fix, how you verified. Paste failing-then-passing repro output verbatim.

### refactoring

**Behavior stays, structure changes.** _You own the contract. The structure changes. The behavior does not._

Run [issue-intake](#issue-intake) (unless already handed a linked issue) → pin the behavior contract with a characterization test → name the missing structure → name the target shape → subtract before you add → move in small steps that keep the pin green → prove behavior unchanged on the real artifact → confirm reader load went down → small ordered commits.

If the diff does not lower reader load somewhere, it does not ship.

Uses: skill `mf-mode-architect`, principle `model-the-domain`, principle `subtract-before-you-add`, principle `foundational-thinking`, principle `sequence-verifiable-units`, principle `redesign-from-first-principles`, principle `minimize-reader-load`, principle `migrate-callers-then-delete-legacy-apis`, principle `laziness-protocol`, principle `prove-it-works`, playbook [issue-intake](#issue-intake), playbook [figure-it-out](#figure-it-out), playbook [opening-a-pr](#opening-a-pr).

Reply must contain: the structure that changed, the pin you held it against, the equivalence proof, the reader-load delta, what shipped and what got reverted. No new behavior.

### perf-issue

**A measured slowness.** _You own the measurement story. Plan, review, verify the numbers._

Run [issue-intake](#issue-intake) (unless already handed a linked issue) → capture and vet a baseline → trace the code to ground hypotheses → plan and delegate the fix on the `perf-issue` role → parse and compare the artifacts → cite the measurement in the PR → Opening a PR.

No perf ceiling is claimed without running it first.

Uses: skill `mf-mode-architect`, skill `mf-mode-benchmark-checklist`, principle `sequence-verifiable-units`, playbook [issue-intake](#issue-intake), playbook [opening-a-pr](#opening-a-pr).

Reply must contain: baseline number, post-fix number, delta, artifact path.

### visual-parity

**Two implementations must look pixel-identical.** _You own pixel-exact equivalence. The baseline is the spec. You do not touch it._

Run [issue-intake](#issue-intake) (unless already handed a linked issue) → establish a visual regression baseline first → hold the anti-shortcut rules (no harness edits, no baseline tampering) → migrate one component at a time, one owner per worktree → image-diff each one → Opening a PR per component or safe batch.

The baseline is the spec and is never edited to make a diff pass.

Uses: principle `separate-before-serializing-shared-state`, playbook [issue-intake](#issue-intake), playbook [opening-a-pr](#opening-a-pr).

Reply must contain: components migrated, the diff result for each, the baseline harness location, what's left.

### authoring-a-skill

**Writing or editing a `SKILL.md`.** _You own the skill's voice._

Use `mf-skills-create` for a new skill or `mf-skills-modify` for an existing one → validate frontmatter, referenced files and cross-skill links → add tests if structural → Opening a PR.

When in doubt, delete. Keep only prose that changes a decision.

Uses: skill `mf-skills-create`, skill `mf-skills-modify`, principle `encode-lessons-in-structure`, playbook [opening-a-pr](#opening-a-pr).

Reply must contain: summary of the skill, key design decisions, validation notes.

### investigation

**A read-only question: how does X work, why was Y built this way, are we sure?** _You own the answer. Plan, route, write._

Trace the code (route motivation questions through `mf-mode-why`) → produce Overview / Key Concepts / How It Works / Where Things Live / Gotchas, or a tradeoffs table for a decision → run `mf-mode-unslop` over the reply.

Changes nothing. If the premise is wrong, say so.

Uses: skill `mf-mode-architect`, skill `mf-mode-unslop`, skill `mf-mode-why`.

Reply must contain: the investigation output. For "are we sure?" answers, include your real judgment with reasons. Push back if the premise is wrong (see Autonomy).

### light-research

**A quick, less rigorous research question.** _You own the answer. Launch the senior researcher in the current worktree and save an evidence-only report._

Launch the `senior-researcher` with `mf mode workspace spawn --name <name> --cwd "$PWD" --prompt "<kickoff>"` (no new git worktree and no issue tracking) → frame the topic, done predicate, evidence, and scope and write non-blocking `plan.md` → light first pass → plan 3 to 5 groups, one junior per group, no subgroup tree → dispatch `junior-researcher` briefs in parallel with the `mf-mode-junior-researcher` profile using the `mf-mode-research` evidence schema, budget, and prompt-injection rule → sift once with the conflict protocol and run at most one follow-up round for material conflicts and obvious gaps → synthesize evidence only with citations and measured, inferred, or guess labels → write a scannable i-have-adhd report from the `mf-mode-research` template under gitignored `scratchpad/<workspace>/` with answer and next action first, `What to spot-check`, lists capped at five, compact Mermaid/tables, linked detail, and every report-contract section → run `mf mode research check --workspace <workspace> --mode light --dir "$PWD"` before replying → reply with a short summary and the report path.

Excludes the Experimentalist. No code changes.

Uses: skill `mf-mode`, skill `mf-mode-research`.

Reply must contain: a short i-have-adhd summary with confidence and caveats, the validator result, and the report path or link.

### deep-research

**A long-running, thorough research question.** _You own the answer. Launch the senior researcher in the current worktree, loop on contradictions and gaps, and save an evidence-only report._

Launch the `senior-researcher` with `mf mode workspace spawn --name <name> --cwd "$PWD" --prompt "<kickoff>"` (no new git worktree and no issue tracking) → frame the topic, done predicate, evidence, and scope and write non-blocking `plan.md` → light first pass → plan multiple groups and subgroups and iterative rounds with named conflict or gap triggers and hard caps → dispatch `junior-researcher` briefs in parallel with the `mf-mode-junior-researcher` profile using the `mf-mode-research` evidence schema, budget, and prompt-injection rule → maintain `sources.tsv`, `claims.tsv`, `conflicts.tsv`, and `queries.tsv` and run iterative fresh-junior loops for material conflicts and gaps plus the deep adversarial pass, logging triggers, outcomes, and stop reason → optionally dispatch the `experimentalist` with the `mf-mode-experimentalist` profile for conflicting empirical or metric claims, given a precise question, hypothesis, method, success threshold, and conflict ID, working only inside `scratchpad/<workspace>/experiments/<slug>/` and returning exact commands, versions, raw measurements, threshold result, artifact paths, and limitations → synthesize evidence only with citations and measured, inferred, or guess labels → write a scannable i-have-adhd report from the `mf-mode-research` template under gitignored `scratchpad/<workspace>/` with answer and next action first, `What to spot-check`, lists capped at five, compact Mermaid/tables, linked detail, and every report-contract section → run `mf mode research check --workspace <workspace> --mode deep --dir "$PWD"` and the fresh read-only verifier before replying → reply with a short summary and the report path.

No code changes. Keep conflicts visible.

Uses: skill `mf-mode`, skill `mf-mode-research`.

Reply must contain: a short i-have-adhd summary with confidence and caveats, validator and verifier results, and the report path or link.

### prototype

**A design or behavioral decision that is cheaper to see than to argue.** _You own the design decision, not the code. The prototype is a throwaway instrument. The real build follows Feature._

Scope the one decision → gather references if the space is open → build throwaway in a scratch dir → put alternatives behind one switcher → verify each on the matching surface → present tradeoffs and a recommendation.

The output is the decision plus a throwaway artifact, never shippable code. The real build follows `feature`.

Uses: skill `mf-mode-architect`, principle `exhaust-the-design-space`, playbook [feature](#feature).

Reply must contain: the variants explored, the evidence (screenshots for a visual decision, the observed output or timing for a behavioral one), tradeoffs, your recommendation, and.

### runtime-forensics

**A live symptom: a leak, an idle-CPU spin, a glitch.** _You own the diagnosis. Instrument the live process, don't theorize from source._

Capture the live signal on the matching surface → reduce it to the smoking gun → prove the mechanism with injected instrumentation → map it back to a source line.

Instrument the running process, do not theorize from source. No fix unless asked.

Uses: principle `guard-the-context-window`.

Reply must contain: the signal captured, the reduced finding, how you proved the mechanism, the source location, artifact paths. No fix unless asked. Hand back to Bug fix or Perf o.

### trace-forensics

**A profiling artifact already exists (cpuprofile, trace, spindump, heap snapshot).** _You own the diagnosis from the artifact._

Identify the format and load it (in a subagent) → transform it into something queryable, such as sqlite → narrow to the cause → attribute it to source → diff a paired capture if you have one.

The artifact is a fixed dataset: read it, do not re-run it. Hands back a diagnosis, not a fix.

Uses: principle `guard-the-context-window`, playbook [runtime-forensics](#runtime-forensics).

Reply must contain: the artifact and format, the reduced finding, the source location, the artifact paths, and whether a paired capture confirmed it.

### multi-phase-plan

**Work that spans phases or stacked PRs.** _You own the plan, not the code. The plan is a checklist an owner runs box by box and the operator audits from the evidence._

Skip the plan if it is one or two files → settle open questions by prototype → write the plan file (PR ids in landing order, dependency graph, a checklist) → every PR needs unit, live and perf boxes checked → hand back the path and stop.

Execution starts only on the operator's explicit go.

Uses: principle `sequence-verifiable-units`, playbook [prototype](#prototype).

Reply must contain: the plan path, the PR ids with their dependencies and the review-gated set, and what stays unproven.

### hillclimb

**Sustained improvement of one metric against a target.** _You own the metric and the experiment's integrity. Supervise and review. Delegate the attempts._

Run [issue-intake](#issue-intake) (unless already handed a linked issue) → ground the workload and architecture → build and freeze the measurement harness → open a `decision.tsv` log → one hypothesis per iteration with before/after measurement → push past plateaus → stop when the target is met → Opening a PR with accepted wins stacked in order.

One commit per accepted win. Rejected attempts are reverted, never left to ride.

Uses: skill `mf-mode-benchmark-checklist`, skill `mf-mode-show-me-your-work`, principle `guard-the-context-window`, principle `build-the-lever`, principle `sequence-verifiable-units`, principle `laziness-protocol`, principle `prove-it-works`, principle `separate-before-serializing-shared-state`, playbook [issue-intake](#issue-intake), playbook [opening-a-pr](#opening-a-pr).

Reply must contain: the metric and target, baseline to final with the percent delta, iterations run (kept vs reverted), each accepted fix on one line, the `decision.tsv` path, and .

### eval

**Testing how a skill or prompt change affects agent behavior.** _You own the experiment design. Plan, blind, run, synthesize._

Frame the variant and rubric → set up sanitized environments → write one organic prompt → spawn N candidates on different models → spawn one blinded judge → verify the chain from transcripts, not self-report → read every output yourself and synthesize.

Nothing the candidate sees may hint that it is being tested.

Uses: skill `mf-mode`, skill `mf-mode-arena`.

Reply must contain: variant under test, rubric, per-candidate notes, judge's verdict, your synthesis, and a recommendation for whether to promote the variant.

### autonomous-run

**A long task that should run to completion without stopping.** _You own the exit condition. Define done, then drive to it without stopping._

State a checkable exit condition → pick the wake mechanism (watcher on an event, or a heartbeat) → each iteration makes the smallest justified change and verifies it → handle mid-run discoveries yourself → checkpoint every iteration → stop only when the predicate is met.

A plateau is not a stop, and the predicate is never relaxed to declare victory.

Uses: skill `mf-mode`, skill `mf-mode-show-me-your-work`, principle `sequence-verifiable-units`.

Reply must contain: the exit condition, iterations run, what landed, what was discarded, final predicate state.

### figure-it-out

**A task no playbook fits, or large, cross-cutting, or unattended work (`/mf-mode-figure-it-out`).** _You own the workflow. Design it before any code._

Frame done as a falsifiable predicate and pick the rigor level → design the workflow (atomic units, riskiest first, verification harness before the work, `mf-mode-architect` for one-way doors) → run each unit as an experiment against the predicate → keep the audit trail with `mf-mode-show-me-your-work` → verify the whole on the real product.

Multi-phase plan stops at the plan. Figure it out executes it.

Uses: skill `mf-mode-architect`, skill `mf-mode-arena`, skill `mf-mode-show-me-your-work`, principle `prove-it-works`, principle `never-block-on-the-human`, principle `foundational-thinking`, principle `laziness-protocol`, principle `separate-before-serializing-shared-state`, principle `sequence-verifiable-units`, principle `encode-lessons-in-structure`.

Reply must contain: the playbook you designed, the rigor level and why, the decision-trail path, what's verified against the predicate, and what's still open.

### issue-intake

**Inspecting or creating a tracking issue and classifying the task.** _You own the tracking record and task classification._

Fetch trunk → inspect an existing issue with `mf mode issue view <id>` or create one with `mf mode issue create` (halt and ask the user if no issue provider is configured; never run tracker CLIs directly) → classify the task into its target execution playbook (`feature`, `bug-fix`, `refactoring`, `perf-issue`, `visual-parity`, `hillclimb`).

Reply must contain: the issue id and URL, the classified execution playbook, and any missing context or halt reason.

### worktree-setup

**Creating and surfacing an isolated git worktree off trunk.** _You own the isolated workspace._

Symmetric pair to [worktree-cleanup](#worktree-cleanup). Fetch trunk → create a clean branch (`feat/<slug>`, `fix/<slug>`, `refactor/<slug>`) and worktree off `origin/<trunk>` → bootstrap dependencies if needed → surface it via `mf mode workspace open --cwd <path> --name <name>`. Never invoke terminal-multiplexer CLIs directly.

Reply must contain: the worktree path, branch name, base commit, bootstrap status, and the surfaced workspace id or provider message.

### opening-a-pr

**The last step of nearly every other playbook.**

Work from a worktree off trunk → rebase into small landable commits (stage by explicit path, scope from the path, never bypass a hook) → run `/mf-mode-deslop` → conventional-commits title → a body from `mf mode pr template` (Summary, What changed, Decisions, Proof, Blast Radius, Verification, Follow-ups), proof attached with `gh pr edit --attach` (images and videos only, never an `assets/*` branch), no error from `mf mode pr check` → open the PR ready, not draft.

Opening a PR does not start a babysit.

Uses: skill `mf-mode-deslop`.

### babysit

**Driving a PR or stack to merge-ready.** _You own the merge frontier. Declare a mode, clear one PR at a time, stop where the human's call begins._

Declare a mode (`drive`, `threads-only`, `check`) → handle conflicts, then review threads, then CI, in that order → triage bot comments skeptically → stop where the human's call begins.

Never rebases, retargets or force-pushes. A conflict is reported, not resolved. Owner approval is a wait.

### shipping

**Landing a green stack.** _You own what lands. Verify each PR independently, land only the verified run from the root, then keep your hands off the stack._

Resolve the forge → verify each PR independently with an agent that did not write it → land only the contiguous verified run from the bottom → re-check verdicts still match the code (`git patch-id`) → merge bottom-up, one at a time → leave the stack alone while it lands → stop at the ceiling.

Green CI and a bot approval are not verdicts.

Reply must contain: the verified run and its ceiling, each PR's verdict and who produced it, what landed and how you confirmed it, and what the next gap needs.

### autopilot-full

**Many independent PRs to take all the way to merged.** _You own the verdicts, never the PRs. One owner carries each PR from build to merge, and nothing merges until your swarm, which never wrote the code, has proven the code that lands._

Honor the operator's gates → spawn one isolated owner per PR → run owners in parallel off trunk → swarm-verify once at the code-ready head → owners merge only what you verified → run the root layer (countersign gate loosening, hourly audit loop) → stand down on the operator's stop.

You own the verdicts, never the PRs.

Uses: skill `mf-mode-deslop`, skill `mf-mode-ketchup`, skill `mf-mode-no-comments`, skill `mf-mode-show-me-your-work`, skill `mf-mode-swarm`, playbook [opening-a-pr](#opening-a-pr), playbook [babysit](#babysit), playbook [shipping](#shipping).

Reply must contain: catch the operator up per the mf-mode-ketchup skill, covering each PR's state and verdict, what merged, countersigns and why, open operator gates, and parke.

### autopilot-stack

**Autopilot-full, but the operator reviews and lands the PRs.** _In place of step 5, stop at verified._

Run `autopilot-full` with two changes: stop at verified instead of merging, and stack a PR only on a PR it builds on.

After the handoff nobody pushes without the operator's go.

Uses: playbook [opening-a-pr](#opening-a-pr).

Reply must contain: list each PR with its verdict, in place of what merged.

### worktree-cleanup

**Cleaning up a merged run or reclaiming disk from unused worktrees and stale simulators.**

Run `bash .agents/skills/mf-mode/scripts/worktree-audit.sh` and cross-check pinned and active chats before deleting anything. For post-merge cleanup, verify the PR and branch tips, then remove the worktree and its branches. Keep assets branches referenced by merged PR bodies. For a sweep, keep branch refs and reclaim only the confirmed worktrees, simulators, and caches in scope. Verify the cleanup before closing any matching workspace via `mf mode workspace close`.

Reply must contain the scope, gates checked, verified removals, and the reason for every skipped step. For a sweep, include disk space before and after.

## Skill or playbook

Make a procedure a playbook when only mf-mode reaches it and only one workflow uses it. Keep it a skill when either of these holds:

- A user reaches it outside mf-mode, from a plain request in any tool. Only `mf playbooks` reads playbooks, and standalone skills in `.agents/skills/` must work without any CLI.
- Several playbooks or every mf-mode task use it.

A slash command alone does not keep a procedure a skill. When the body moves to a playbook, the skill stays as a short entry that runs `mf playbooks show <name>`, as `/mf-mode-figure-it-out`, `/mf-mode-recall`, and `/mf-mode-tdd` do.

## Where playbooks come from

The playbooks are montflow's own and are edited in place. After changing one, run `bun run generate:payload` in `packages/mf-mode` and `bun run mf-doctor` at the root, then `mf mode verify`.
