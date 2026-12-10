---
"@montflow/cli": patch
---

`mf` now builds for Node and its bin starts with `#!/usr/bin/env node`, so `npx @montflow/cli` runs on Windows and other machines without Bun. `bunx @montflow/cli` still works.
