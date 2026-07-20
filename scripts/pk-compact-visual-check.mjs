/* 紧凑对战态视觉验证：两个移动视口浏览器打一局快速匹配 PK。
 * 视口 390×500 模拟软键盘弹起后的矮视口（visualViewport.height ≤ 520 触发紧凑态），
 * 随后把一端改回 390×844 验证布局能切回完整态。
 *
 * 注意：dev 模式（next dev + StrictMode）下 PK 自动开局会被二次挂载复位，
 * 计时会卡在 60 秒，请对生产构建运行本脚本：
 *   NEXT_PUBLIC_PK_WS_URL=ws://localhost:4320/api/pk/v1/ws \
 *   NEXT_PUBLIC_LEADERBOARD_API_URL=http://localhost:4320/api/leaderboard/v1 \
 *   npm run build
 *   python3 -m http.server 3001 --directory out
 *   BASE_URL=http://localhost:3001 node scripts/pk-compact-visual-check.mjs
 */
import { chromium } from "playwright";
import { mkdirSync } from "fs";
import { join } from "path";

const BASE = process.env.BASE_URL || "http://localhost:3001";
const OUT = join(process.cwd(), ".cache", "pk-compact-check");
mkdirSync(OUT, { recursive: true });

const UA =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";

async function makePage(browser, viewport) {
  const ctx = await browser.newContext({
    userAgent: UA,
    viewport,
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  });
  return ctx.newPage();
}

async function enterQueue(page, nickname) {
  await page.goto(`${BASE}/pk/shenzhen`, { waitUntil: "domcontentloaded" });
  await page.fill("#pk-nickname", nickname);
  await page.getByRole("button", { name: "开始匹配" }).click();
}

const restOf = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll(".game-signboard .typing .rest")]
      .map((s) => s.textContent)
      .join("")
  );

const browser = await chromium.launch();
try {
  const compact = { width: 390, height: 500 };
  const pageA = await makePage(browser, compact);
  const pageB = await makePage(browser, compact);

  await enterQueue(pageA, "测试甲");
  await enterQueue(pageB, "测试乙");

  // 双方都等到准备按钮出现（已配对）再点准备
  for (const page of [pageA, pageB]) {
    await page
      .getByRole("button", { name: "我准备好了" })
      .waitFor({ state: "visible", timeout: 20_000 });
  }
  await pageA.getByRole("button", { name: "我准备好了" }).click();
  await pageB.getByRole("button", { name: "我准备好了" }).click();

  // 倒计时 3 秒后进入对局
  for (const page of [pageA, pageB]) {
    await page.waitForSelector(".game-signboard", { timeout: 20_000 });
  }

  // 读出当前站剩余拼音照打，制造真实进度差。
  // dispatchEvent 绕过 pulse 动画导致的 playwright「元素不稳定」等待。
  const typeInto = async (page, text) => {
    await page.locator(".mobile-kb-btn").dispatchEvent("click");
    if (text) await page.keyboard.type(text, { delay: 55 });
  };
  await typeInto(pageA, await restOf(pageA)); // A 打完两站
  await pageA.waitForTimeout(600);
  await typeInto(pageA, await restOf(pageA));
  await typeInto(pageB, (await restOf(pageB)).slice(0, 4)); // B 只打 4 个字母
  await pageA.waitForTimeout(2200);

  await pageA.screenshot({ path: join(OUT, "pk-compact-a.png") });
  await pageB.screenshot({ path: join(OUT, "pk-compact-b.png") });

  // 同一对局中把 A 端视口拉回全高 → 应恢复完整布局
  await pageA.setViewportSize({ width: 390, height: 844 });
  await pageA.waitForTimeout(800);
  await pageA.screenshot({ path: join(OUT, "pk-fullheight-a.png") });

  console.log("screenshots saved to", OUT);
} finally {
  await browser.close();
}
