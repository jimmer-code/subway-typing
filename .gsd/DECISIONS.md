# Architecture decisions

Current product behavior, module responsibilities, verification, and production operations are summarized in [`docs/MAINTAINER_GUIDE.md`](../docs/MAINTAINER_GUIDE.md).

## 2026-08-21 — Cross-city overall leaderboard

- Add a derived overall board at `GET /api/leaderboard/v1/entries?city=all`. It is a read-time view over existing personal bests, not a new ranked-run type and not a dual-written `board_key`.
- Keep loop and adventure, human and AI, and each input method on separate overall boards. Loop overall also collapses lines. Each player appears once, using the same `isBetter` order as the source mode.
- Do not bump `LEADERBOARD_RULESET_VERSIONS`. Existing city/line partitions stay the source of truth; overall listing filters to the live ruleset (`loop` r1, `adventure` r2).
- Denormalize `arena`, `mode`, `city`, `line_id`, `input_method`, and `ruleset_version` onto `leaderboard_entries` at startup and on write so overall queries do not parse `board_key`.
- The static page is `/leaderboard/all/`. Home and post-submit jumps still go to the city board. Period labels are 本周 / 历史 so they do not collide with 跨城总榜.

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

## 2026-07-20 — Spaced Chinese romanization display and English input

- Keep quanpin, Jyutping, and shuangpin input targets compact. Display their syllables with non-input visual spaces derived from `fullPinyin`, `fullJyutping`, or the selected shuangpin scheme.
- Make one ASCII space between London English words a required target key. Lowercase the target, remove apostrophes and periods inside words, and treat hyphens, ampersands, parentheses, and other punctuation as word boundaries without making punctuation itself typeable.
- Map visual-only Chinese spaces around the real target indices so the caret and typed/rest colors advance without consuming an input event. Ignore extra Chinese space presses in the client; the server accepts space key events only for English.
- Render both visual and required spaces at a stable visible width. Only required English spaces count toward WPM, accuracy, adventure `targetUnits`, and PK progress.
- Keep loop on ruleset 1 and adventure on ruleset 2. Chinese matching and scoring are unchanged, and London English is a new, not-yet-published board rather than a mutation of existing ranked data.
