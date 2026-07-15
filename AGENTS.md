<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Project context

Before changing this project, read `README.md` and `docs/MAINTAINER_GUIDE.md`.
They are the current source of truth for product behavior, leaderboard rules,
local verification, and production deployment. Keep them updated when behavior
or operations change.

Non-negotiable product constraints:

- Leaderboard submission is user-initiated from the result screen, never automatic.
- The first submission asks for a 2-12 character nickname; no login is required.
- Loop and adventure leaderboards remain separate.
- Ranked scores are recalculated by replaying input events on the server.
- Production stays a static Next.js export plus the existing leaderboard sidecar.
