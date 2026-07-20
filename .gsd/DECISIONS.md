# Architecture decisions

Current product behavior, module responsibilities, verification, and production operations are summarized in [`docs/MAINTAINER_GUIDE.md`](../docs/MAINTAINER_GUIDE.md).

## 2026-07-15 — Anonymous ranked leaderboard

- Keep the Next.js application as a static export. Dynamic leaderboard traffic is handled by a same-origin sidecar API behind Caddy.
- Use Node.js and SQLite because the existing host already runs Node services and leaderboard writes are small and transactional.
- Initially rank only the fixed 60-second `loop` mode; this was superseded by the adventure-board decision below.
- Partition boards by city, line, input method, and scoring ruleset. Shuangpin schemes share a board because every syllable is two keys.
- Identify a player with a long-lived opaque HttpOnly guest cookie. Clearing site data intentionally creates a new identity; cross-device sync requires a future login feature.
- Never accept client-calculated scores. A one-time run records input events, and the server replays the canonical station targets to calculate the result.
- Keep one personal best per player for the current Shanghai-time ISO week and for all time. List endpoints use opaque cursor pagination with a hard maximum of 100 rows.

## 2026-07-15 — Separate adventure leaderboard

- Add adventure journeys without mixing them into loop boards. Adventure boards are partitioned by city, input method, and ruleset; loop boards remain partitioned by city, line, and input method.
- Adventure ruleset 1 initially ranked personal bests by stations completed, then WPM, then accuracy. This ordering is retained only in the preserved r1 data; the live adventure board uses r2 below. Loop ranking continues to use score, accuracy, and stations completed.
- Store and validate the exact consecutive station route when the run is issued so the server can replay partial and reversed journeys canonically.
- Preserve `/v1` compatibility: omitted `mode` means `loop`, while adventure is an additive `mode=adventure` contract.

## 2026-07-15 — Adventure leaderboard ruleset 2

- Replace stations-first ranking with a journey score based on the integer base score, a 30-second duration factor, and a bounded canonical-route factor. The route factor ranges from 0.75 to 1.00 so route length matters without making arbitrarily long journeys dominant.
- Derive `targetUnits` from the frozen canonical route on the server. Require at least 100 full-pinyin characters, 60 shuangpin keys, or 30 Hanzi characters for a public adventure result. Short routes remain playable as unranked practice.
- Rank adventure r2 by journey score, accuracy, WPM, `targetUnits`, achievement time, then player ID. Use the same order when selecting a player's weekly and all-time personal best.
- Keep loop on ruleset 1 and move adventure to ruleset 2. Health responses expose both per-mode versions while retaining the legacy global r1 field for compatibility.
- Backfill r2 from every successful historical r1 adventure run, not only the old personal-best rows. Recompute weekly and all-time bests transactionally, preserve all r1 data, and guard the migration with an idempotent marker.
- The full formula, production replay evidence, migration record, and verification cases are recorded in [`tasks/adventure-leaderboard-v2/README.md`](../tasks/adventure-leaderboard-v2/README.md).

## 2026-07-20 — Spaced quanpin and English input

- Make one ASCII space between every full-pinyin syllable a required target key, using the canonical `fullPinyin` field. Keep Jyutping and shuangpin targets compact.
- Make one ASCII space between London English words a required target key. Lowercase the target, remove apostrophes and periods inside words, and treat hyphens, ampersands, parentheses, and other punctuation as word boundaries without making punctuation itself typeable.
- Render target spaces at a stable visible width and accept them through desktop keydown, hidden text inputs, and mobile soft-keyboard input. Required spaces count as correct keys for WPM, accuracy, adventure `targetUnits`, and PK progress.
- Move loop to ruleset 2 and adventure to ruleset 3 because matching and score inputs changed. Do not backfill old results into the new boards: historical players did not type the new spaces.
- Preserve old open runs and historical replay behavior. Loop r1 and adventure r1/r2 use compact romanized targets; loop r2 and adventure r3 use spaced targets. Adventure r3 otherwise retains the r2 journey-score formula and ranking order.
