---
name: deep-research
kind: execution
description: "Long-running, thorough research using a senior researcher, iterative junior research loops, optional experiments, and an evidence-only report."
skills:
  - mf-mode
---

# Deep research

**You own the answer. Launch a senior researcher in the current worktree, loop until contradictions and gaps are settled, and save an evidence-only report.**

`deep-research` is the long-running, thorough research mode. Research runs create no tracking issue, no issue binding, no new git worktree, and no code changes. Write the report under a gitignored `scratchpad/<workspace>/` path.

1. **Launch the senior researcher in the current worktree.** Run `mf mode workspace spawn --name <name> --cwd "$PWD" --prompt "<kickoff>"`. `workspace spawn` launches the `senior-researcher` role when set, else falls back to `orchestrator`, else the harness you run in. Do not create a new git worktree and do not create or bind a tracking issue. The kickoff gives the topic, the mode (`deep-research`), the playbook (`mf playbooks show deep-research`), and the done predicate. The spawned senior researcher uses the `senior-researcher` role and the `mf-mode-senior-researcher` profile. If a senior researcher is already spawned for this topic, continue with the research steps below instead of spawning another.
2. **Frame.** Restate the topic, define the done predicate and what counts as evidence, and set the scope.
3. **Light first pass.** The senior researcher uses existing knowledge, then does light web or other available search only when needed to map the space.
4. **Plan groups and subgroups.** Split the topic into multiple groups and subgroups, each with concrete questions, search angles, and expected evidence. Plan for iterative loops.
5. **Dispatch juniors in parallel.** For each group or subgroup, run `mf mode roles resolve junior-researcher` and follow its `next=` instructions. Give each self-contained brief the exact subgroup, questions, source preferences, output schema, and evidence and bias rules. Keep prompts neutral and non-leading, and explicitly ask for counter-evidence. Spawn each junior with the `mf-mode-junior-researcher` profile in parallel where independent. Juniors return caveman-compressed evidence reports using the `caveman-compression` skill: findings, source links, dates, raw notes, and uncertainty only, with no recommendations or speculation unless clearly labeled.
6. **Sift and loop.** Compare the reports, keep real disagreements visible, and flag contradictions and gaps. Dispatch fresh juniors in iterative loops to investigate conflicting claims or uncovered areas. Keep looping while the mode and done predicate call for it; this mode can run for a long time. Never smooth conflicting evidence into a forced single narrative.
7. **Synthesize evidence only.** Every claim cites a junior report, source, or experiment result. Label each claim as measured, inferred, or guess. Never invent or extrapolate source content; missing evidence is a gap. Keep provenance for every claim: URL or reference, author or publisher where relevant, publication and access date. Prefer primary sources over secondary summaries and flag stale or weak sources.
8. **Write a scannable report.** Save the Markdown report at `scratchpad/<workspace>/report.md` under a gitignored `scratchpad/<workspace>/` directory. Apply the `i-have-adhd` style to the report: lead with the answer and one next action; use short paragraphs, numbered lists of at most five items, and compact tables or one Mermaid diagram; link detail in sibling files instead of pasting junior reports, raw ledgers, or full source tables. Keep the report under 250 lines unless the topic truly needs more. Include every report-contract section: answer and executive summary with confidence and main caveats; method and scope including what was not searched; findings by topic each with citations; diagrams and tables; glossary; conflicts and how they were resolved or left open; open questions and gaps; sources list; experiment artifacts and paths when experiments ran. A wall of text is a defect: revise the report before replying.
9. **Reply in i-have-adhd style.** Reply with the answer, confidence, main caveats, and the report path or link. Keep it short.

## Experimentalist

In `deep-research`, the senior researcher may dispatch the `experimentalist` role with the `mf-mode-experimentalist` profile when conflicting empirical or metric claims need real measurement. Run `mf mode roles resolve experimentalist` and follow its `next=` instructions.

- Give the experimentalist a precise question, hypothesis, method, and success threshold.
- The experimentalist works only inside an isolated gitignored `scratchpad/<workspace>/` directory, with its own virtualenv, container, or flake inside as fits the stack. It writes nothing tracked.
- The experimentalist returns exact commands, environment and versions, raw measurements, artifact paths, and limitations. Include experiment artifacts and paths in the report contract.

## Reply

A short summary of the answer with confidence and main caveats, plus the path or link to the report saved under gitignored `scratchpad/<workspace>/`. Lead with the answer or next action and stay short.
