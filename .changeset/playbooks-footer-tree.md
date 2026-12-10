---
"@montflow/playbooks": minor
---

`mf playbooks show` now prints one required-context footer for the whole playbook tree. It names every descendant playbook, not only the direct children, and it unions `skills:` and `principles:` across the tree. Each skill gets a `Run: mf skills show <name>` line. The walk resolves each child through the extension store. A cycle that an extension creates prints a warning in the footer instead of looping. The new `--deep` flag appends each descendant body after its parent, and `--skip <a,b>` leaves out playbooks already in context and marks them skipped. Both flags also work on the `mf playbooks <names>` shorthand.
