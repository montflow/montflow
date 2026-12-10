---
name: mf-mode-tdd
description: "Use only when the user explicitly asks for TDD, a failing test, or a regression test, OR when the bug has an obvious cheap local test target. Skip when the test path is unclear, expensive, integration-heavy, or not requested."
id: 1387c3b0478f29cb
author: Lauren Tan
version: 0.15.47
license: MIT
disable-model-invocation: true
---

# TDD Bug Fix

Run `mf playbooks show bug-fix --section "Failing test first"` and follow it: a focused regression test that fails before the fix and passes after it, or the closest executable check when a test is impractical. When `mf` is not on your PATH, run it as the **mf-mode** skill says.

**Reply:** the failing-before test or check and the failure it produced, the passing-after run, and, when failing-before evidence could not be shown, why and the closest regression check used instead.
