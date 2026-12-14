---
"@montflow/principles": minor
"@montflow/playbooks": minor
---

Add `mf principles create|modify` and `mf playbooks create|modify` so agents write repository extensions through the CLI instead of editing files by path. `create` writes a new extension and refuses a name the extension store already holds. `modify` replaces the supplied fields of an existing extension and keeps the rest. Both commands verify the resolved document before they write, write nothing when it has an error, and never change the shipped store. Running `modify` again with the same values leaves the file unchanged.
