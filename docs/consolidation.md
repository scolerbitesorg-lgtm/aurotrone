# What is merged into this build

Running record of which source trees and agent work are inside this repository, and
which are not. Updated 2026-12-23.

## In

| What | Source | Where |
| --- | --- | --- |
| UNY Python agent (rounds 34-46: reply hygiene, telegram chunking, /start + /help, identity boilerplate, deterministic file task, false-claim scrub, deterministic maths, reminder parser + scheduler, long file-create) | `github.com/aurotrone/uny-aurotrone` @ `1bc0212` (round 33.3) plus the 12 round commits from the `arow-cpu` studio repo | `uny/` (38 files) |
| UNY WhatsApp bridge | same | `uny-wa/` (3 files) |
| UNY pytest suite (40 modules) | same | `tests/` |
| Build, CI, licence and endpoint fixes; pnpm `minimumReleaseAge` gate for `@openclaw/*` sub-packages | this repository, commits `6992295..f3f192b` | whole tree |

The UNY import is additive: no file that existed before it was changed.

## Not in yet

- **ARO's download and captcha fixes** (4 patches: HTML/JSON/empty-body download refusal, `.crdownload`/`.part` + timeout guards, append-only decision ledger, human-shaped captcha helpers, captcha handoff). Those patches are written against the flat-JS `scolerbitesorg-lgtm/aurotrone` tree (`tools2.js`, `tools4.js`, `captcha.js`). This repository has no such files; the equivalent work has to be ported into `extensions/browser/src/browser/` (downloads: `pw-tools-core.downloads.ts`, `pw-download-capture.ts`) rather than applied with `git am`.
- **The old panel app** (`scolerbitesorg-lgtm/aurotrone`, `aaravmalik128-afk1/new-arotrone`). Separate JavaScript codebase. Its features (chat UI, inline live browser pane, `/agents` page, take control / stop task) need porting into this repo's Control UI, not copying.
- **`tobavuvel356/ai-hub`** (private): no access from the merge side, so nothing from it is here.

## Verification

`pnpm install && pnpm build` and `python3 -m pytest tests -q` are run on the
`arow-cpu` Lightning studio for every merge commit on the `consolidate` branch.
