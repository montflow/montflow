---
name: light-research
kind: execution
description: "Quick, less rigorous research using a senior researcher, a few parallel junior researchers, and an evidence-only report."
skills:
  - mf-mode
---

# Light research

**You own the answer. Launch a senior researcher in the current worktree, keep the pass quick, and save an evidence-only report.**

`light-research` is the quicker, less rigorous research mode. Research runs create no tracking issue, no issue binding, no new git worktree, and no code changes. Write the report under a gitignored `scratchpad/<workspace>/` path.

1. **Launch the senior researcher in the current worktree.** Run `mf mode workspace spawn --name <name> --cwd "$PWD" --prompt "<kickoff>"`. `workspace spawn` launches the `senior-researcher` role when set, else falls back to `orchestrator`, else the harness you run in. Do not create a new git worktree and do not create or bind a tracking issue. The kickoff gives the topic, the mode (`light-research`), the playbook (`mf playbooks show light-research`), and the done predicate. The spawned senior researcher uses the `senior-researcher` role and the `mf-mode-senior-researcher` profile. If a senior researcher is already spawned for this topic, continue with the research steps below instead of spawning another.
2. **Frame.** Restate the topic, define the done predicate and what counts as evidence, and set the scope.
3. **Light first pass.** The senior researcher uses existing knowledge, then does light web or other available search only when needed to map the space. Stay quick.
4. **Plan fewer groups.** Split the topic into a small number of groups, each with concrete questions, search angles, and expected evidence. Keep the scope shallow.
5. **Dispatch juniors in parallel.** For each group, run `mf mode roles resolve junior-researcher` and follow its `next=` instructions. Give each self-contained brief the exact group, questions, source preferences, output schema, and evidence and bias rules. Keep prompts neutral and non-leading, and explicitly ask for counter-evidence. Spawn each junior with the `mf-mode-junior-researcher` profile in parallel where independent. Juniors return caveman-compressed evidence reports using the `caveman-compression` skill: findings, source links, dates, raw notes, and uncertainty only, with no recommendations or speculation unless clearly labeled.
6. **Sift once.** Compare the junior reports. Keep real disagreements visible and flag obvious gaps. Run at most one follow-up round, dispatching fresh juniors only for obvious gaps. Never smooth conflicting evidence into a forced single narrative.
7. **Synthesize evidence only.** Every claim cites a junior report, source, or experiment result. Label each claim as measured, inferred, or guess. Never invent or extrapolate source content; missing evidence is a gap. Keep provenance for every claim: URL or reference, author or publisher where relevant, publication and access date. Prefer primary sources over secondary summaries and flag stale or weak sources.
8. **Write a scannable report.** Save the Markdown report at `scratchpad/<workspace>/report.md` under a gitignored `scratchpad/<workspace>/` directory. Apply the `i-have-adhd` style to the report: lead with the answer and one next action; use short paragraphs, numbered lists of at most five items, and compact tables or one Mermaid diagram; link detail in sibling files instead of pasting junior reports, raw ledgers, or full source tables. Keep the report under 120 lines unless the topic truly needs more. Include every report-contract section: answer and executive summary with confidence and main caveats; method and scope including what was not searched; findings by topic each with citations; diagrams and tables; glossary; conflicts and how they were resolved or left open; open questions and gaps; sources list; experiment artifacts and paths when experiments ran (none in this mode). A wall of text is a defect: revise the report before replying.
9. **No Experimentalist.** `light-research` excludes the Experimentalist. Do not create or dispatch an `experimentalist` role in this mode. If a claim needs measurement, leave it as an open question or gap in the report.
10. **Reply in i-have-adhd style.** Reply with the answer, confidence, main caveats, and the report path or link. Keep it short.

## Reply

A short summary of the answer with confidence and main caveats, plus the path or link to the report saved under gitignored `scratchpad/<workspace>/`. Lead with the answer or next action and stay short.
