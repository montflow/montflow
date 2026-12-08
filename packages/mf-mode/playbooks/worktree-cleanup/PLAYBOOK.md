---
name: worktree-cleanup
kind: primitive
description: "Clean up a merged run and close its surfaced workspace, or reclaim disk from unused worktrees and stale simulators."
---

# Worktree and simulator cleanup

Choose post-merge cleanup for the run's own worktree. Choose a disk-reclaim sweep for a set of worktrees, simulators, or caches. State the scope before running either path.

## Required gates for both paths

1. Snapshot and audit. Record `df -h /`. From the repository root, run `bash .agents/skills/mf-mode/scripts/worktree-audit.sh` and wait for the output. Pass `-b origin/<pr-base>` for post-merge cleanup or when the sweep targets a non-default base. Check that the audit covers each candidate from `git worktree list`. Hold unlisted candidates. Stop cleanup for the repository if the audit fails.
2. Cross-check every candidate against pinned and active chats from the operator or sidebar. A chat can use a sibling worktree through an arena or repro worker. A `safe` bucket can still belong to a pinned chat.
3. Resolve usage before deleting. For every `verify-recent-chat` row or uncertain candidate, delegate transcript checks to identify the chat and all worktrees it uses. Hold any candidate with unresolved usage, a pin, or another active session. The run may clean its own worktree after its work is complete. If you cannot obtain the pinned and active set, stop before deleting.

## Post-merge cleanup

1. Record the checkout path, local branch, remote and PR base. Confirm the PR is merged into that base and fetch the base. Check the local and remote branch tips against the fetched base. For a squash or rebase merge, verify the merge result is on the base and the tips match the merged PR head. Hold any tip with work outside the merge. Require empty `git status --porcelain --untracked-files=all` in the worktree.
2. Inspect the active workspace provider with `mf mode workspace resolve` ([output contract](https://github.com/montflow/montflow/blob/main/packages/mf-cli/CONTRACT.md)) before removing the worktree. See **Close workspace last**. From a surviving checkout or the repository's common Git directory, run `git worktree remove <path>` without `--force`. If Git refuses, stop and investigate. Delete the verified local branch and its remote branch if present. If `git branch -d` refuses after a squash or rebase merge, recheck the exact tip against the merged PR before using `git branch -D`. Protect the remote deletion with `--force-with-lease=refs/heads/<branch>:<verified-oid>` so a later push blocks the deletion.
3. A run owns no `assets/<branch>`: proof lives in GitHub's attachment store. `git ls-remote --heads origin 'assets/*'` lists nothing from the run. To retire a leftover assets branch, push its tip to `refs/archive/<branch>`, check the archive ref has the same oid, then delete the branch. Clones skip `refs/archive/*`, and commit-pinned links in merged PR bodies keep resolving.

   ```bash
   git push origin refs/remotes/origin/<branch>:refs/archive/<branch>
   git ls-remote origin refs/archive/<branch>   # same oid as the branch, then:
   git push origin --delete <branch>
   ```
4. Check `git worktree list`, the filesystem, the local refs, and `git ls-remote` for the remote refs. Confirm the checkout and intended branch refs are gone. If any check fails, report what remains and leave the workspace open. On retry, use the recorded checkout path and workspace ID, refresh the gates for remaining items, and verify items already absent. Close the surfaced workspace last.

## Disk-reclaim sweep

1. Pause on irreversible loss. `wip:N` means N tracked uncommitted edits. Show the diff and get a decision before deleting them. For `scratch:N`, name the untracked files and confirm they are disposable. Hold open PRs and candidates in use. Confirm the remaining candidates are merged or abandoned.
2. Inspect the active workspace provider with `mf mode workspace resolve` before removing the worktrees. Run `git worktree remove <path>` for each confirmed worktree and keep its branch refs. Use `--force` only after confirming exactly what it would discard. If files survive removal, inspect them before deleting them, then run `git worktree prune`. Re-list the worktrees and verify the paths are gone.
3. Reclaim simulators and caches within the requested scope. Use `xcrun simctl --set testing delete all` for XCTestDevices clones, `xcrun simctl delete unavailable` for unavailable devices, and `xcrun simctl runtime list` before deleting old runtimes with `xcrun simctl runtime delete <id>`. Other candidates include Xcode `DerivedData` and `iOS DeviceSupport`, Cursor's `state.vscdb.backup` and `snapshots/roots/<root>`, and package caches. Keep caches the operator asked to retain. Record `df -h /` again. Close surfaced workspaces last.

## Close workspace last

- After Git cleanup verifies, close the surfaced workspace through the configured provider via `mf mode workspace close --cwd <path>` (or `mf mode workspace close --id <id>` when a specific workspace or terminal id was recorded). Never invoke terminal-multiplexer CLIs directly from this playbook.
- Preview the action with `mf mode workspace close --cwd <path> --dry-run` first when unsure which target will close.
- If the command halts because no workspace provider is configured, stop and ask the user to configure a global or repo `workspace.json` before closing workspaces automatically, or record the skip when the operator does not use a workspace provider.
- If the target workspace hosts the current agent session, deliver the final reply before closing it, or let the operator close the current tab after the verified summary lands.

## Reply

Name the path you ran, its scope, the audit and chat checks, and the verified removals. Include worktrees, branches, and closed workspaces where applicable. For a sweep, include `df -h /` before and after and the space reclaimed. Name every skipped step and its reason, including any narrowed scope, held candidates, and archived asset branches.
