---
name: investigation
kind: execution
description: "A read-only question. how does x work, why was y built this way, are we sure."
skills:
  - mf-mode-architect
  - mf-mode-unslop
  - mf-mode-why
---

# Investigation

**You own the answer. Plan, route, write.**

Investigation requests are read-only. They produce a cited explanation or a recommendation, not a code change.

1. Trace the code the question is about. For motivation questions, also route through the **mf-mode-why** skill.
2. Throughput checkpoint stays one line: `throughput checkpoint: n/a, read-only investigation`.
3. Produce the output (Overview / Key Concepts / How It Works / Where Things Live / Gotchas), or a recommendation with a tradeoffs table if the request is a decision between alternatives.
4. Apply the **mf-mode-unslop** skill to the reply.

When the investigation finds a recurring local preference that still takes judgment, run `mf packages list --json --dir "$PWD"`. When the `traits` row has `installed: true`, use **mf-traits-review** to assess the candidate and check it against existing traits. Suggest one new or revised trait in the reply if review finds an uncovered criterion, and cite evidence from the investigation. Keep the investigation read-only.

No PR, no babysit, no `mf-mode-architect` unless the investigation precedes a code change. If it does, hand back to the user and re-route to Bug fix or Feature.

## Reply

the investigation output. For "are we sure?" answers, include your real judgment with reasons. Push back if the premise is wrong (see Autonomy).
