/**
 * Local interactive fixture for 「我不是 AI」.
 *
 * Preferred path (sets cookie + seeds data in one browser visit):
 *   open http://localhost:4320/api/leaderboard/v1/dev/claim-human-fixture
 *
 * This script only prints the URL and verifies the API is up.
 * Frontend default: http://localhost:3001
 */
const API =
  process.env.LEADERBOARD_API_URL?.replace(/\/$/, "") ??
  "http://localhost:4320/api/leaderboard/v1";
const FRONTEND =
  process.env.FRONTEND_URL?.replace(/\/$/, "") ?? "http://localhost:3001";

async function main() {
  const health = await fetch(`${API}/health`).then((r) => r.json());
  console.log("API health:", health);

  const fixture = new URL(`${API}/dev/claim-human-fixture`);
  fixture.searchParams.set("frontend", FRONTEND);
  fixture.searchParams.set("city", "shenzhen");
  fixture.searchParams.set("lineId", "1");
  fixture.searchParams.set("method", "quanpin");

  console.log(`
========================================
「我不是 AI」本地交互测试
========================================

1. 确保 web + 排行榜 API 已启动（npm run dev:all 或你当前的 3001/4320）
2. 在浏览器打开下面这个链接（会写入 st_guest Cookie 并跳到 AI 竞技场）：

   ${fixture.toString()}

3. 在 AI 竞技场列表里找昵称「测试本人 · TESTME」那一行
   - WPM 420（≤ 600），右侧应有「我不是 AI」按钮
   - 旁边还有几条演示 AI 成绩作对比
4. 点按钮后该行应移回人类榜（同一线路 / 全拼 / 限时挑战）

人类榜查看：
   ${FRONTEND}/leaderboard/shenzhen?arena=human&mode=loop&method=quanpin&period=week&lineId=1

注意：仅 localhost 可用；生产环境 Host 不是 localhost 时该接口返回 404。
`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
