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

## 运维登记

- ops-hub 登记名：`subway-typing`（`~/ops-hub/portfolio.yaml`，查看用 `ops info subway-typing`）
- ops-hub 运维说明：[`~/ops-hub/deploy/subway-typing/SOURCE.md`](/Users/jimmymacmini/ops-hub/deploy/subway-typing/SOURCE.md)
- 本仓库负责构建、部署步骤和服务内部结构；ops-hub 负责部署在哪台机器、域名、探活和上线/退役记录。两边互相指路，不复制对方的内容。
- 改了部署方式、服务名、端口、域名或数据路径后，同步更新上面的 ops-hub 登记和说明，再在 ops-hub 里运行 `ops docs` 检查。
