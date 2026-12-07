# Commit module

The commit-message rule: montflow takes no `Co-authored-by:` trailers, and
there is no opt-out. `coAuthorLines` returns every offending line (1-based) up
to git's scissors line; `render` formats them as `<label>:<line>: <text>`. The
trailer regex is `CO_AUTHOR`, shared with the PR module. It imports only that
module, so CI runs `scripts/commit-check.ts` with bare bun and no install.

## Does not belong here

- Reading the message file, listing commits with git, and the exit code — those live in `../../../scripts/commit-check.ts`
- Wiring the hook and the CI job — `lefthook.yml` and `.github/workflows/verify.yml` own those
