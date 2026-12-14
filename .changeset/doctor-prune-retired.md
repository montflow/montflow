---
'@montflow/cli': minor
'@montflow/mode': minor
'@montflow/profiles': minor
'@montflow/prompts': minor
'@montflow/references': minor
'@montflow/skills': minor
'@montflow/traits': minor
---

`doctor` now prunes installed copies of the artifacts in a package's `retired` list, including copies that `lock.json` does not list. A copy whose hash equals the `retired` entry's `hash` or its lock hash is unedited. Repair deletes it, and `doctor --check` reports it as `stale`. `doctor` keeps an edited copy as `state=orphan` with a warning that names the release and says to move the copy to your own artifact or delete it. That warning does not fail `--check`. A retired copy is no longer reported as `state=user`. The warning for any edited orphan now ends with "Move it to your own artifact or delete it".
