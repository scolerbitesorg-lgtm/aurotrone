# Consolidated build (23 Dec 2026)

This branch is the merged build that Arow's live server (nova) deploys. It is a different codebase
from the flat-JS tree that used to live in this repository: it is the Aurotrone monorepo, taken from
`scolerbitesorg-lgtm/aurotrone-base` and consolidated here so a token that can only see this
repository can still clone and deploy it.

- Source repository: `scolerbitesorg-lgtm/aurotrone-base`
- Branch here: `consolidate`
- Verified commit: `bab6877f` (merge of aro-captcha-handoff over the decisions ledger)
- Build check on that commit: `pnpm install --no-frozen-lockfile`, `pnpm runtime:scripts:gen`,
  `pnpm build` (10m 53.6s, dist 492M, `Aurotrone 2026.12.15 (e1dbc17)`), `pytest tests` 286 passed,
  browser extension lane 22 passed (download guard 13, captcha handoff 9), no token in the clone's
  git config.

## What is in it

- `uny` and `uny-wa` work (r33.3 to r47), including the deterministic path-traversal refusal on
  file-create.
- Download guard: bytes are checked before a download is kept (HTML/JSON/empty/partial refused).
- Decisions ledger: append-only record of what was chosen and why, with supersede.
- Captcha handoff module: a detected challenge is handed to the user, never answered by the agent.
- The fork's CI guard that skips the differential block when `.ci-harness` is absent.

## Not in it yet

- Captcha handoff is a module plus a route; wiring it into the navigate flow is on a later branch
  (`captcha-wiring`) and is not part of the verified commit above.
- Human-shaped input helpers for ordinary form fields are not written yet.
- `test/plugin-*release.test.ts` still needs the release workflow files to run.

## Build and run

```
pnpm install --no-frozen-lockfile
pnpm runtime:scripts:gen
pnpm build
python3 -m pytest tests -q
```
