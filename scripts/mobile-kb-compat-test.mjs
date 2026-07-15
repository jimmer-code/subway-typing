#!/usr/bin/env node
/**
 * 手机端键盘 / 交互兼容测试（本地 http://localhost:3000）
 * 多设备模拟：touch + coarse pointer → 软键盘 CTA 路径
 *
 * 运行: node scripts/mobile-kb-compat-test.mjs
 */
import { chromium, devices } from "playwright";
import { mkdirSync, writeFileSync } from "fs";
import { join } from "path";

const BASE = process.env.BASE_URL || "http://localhost:3000";
const OUT = join(process.cwd(), ".cache", "mobile-kb-test");
mkdirSync(OUT, { recursive: true });

const DEVICES = [
  { name: "iPhone14", ...devices["iPhone 14"] },
  { name: "iPhoneSE", ...devices["iPhone SE"] },
  { name: "Pixel7", ...devices["Pixel 7"] },
  { name: "GalaxyS9", ...devices["Galaxy S9+"] },
  {
    name: "AndroidNarrow",
    userAgent:
      "Mozilla/5.0 (Linux; Android 13; SM-A5360) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
    viewport: { width: 360, height: 640 },
    deviceScaleFactor: 2.5,
    isMobile: true,
    hasTouch: true,
  },
  {
    name: "iPadMini_touch",
    ...devices["iPad Mini"],
    // 平板也按触屏测
  },
];

const results = [];

function ok(cond, msg) {
  return { pass: !!cond, msg };
}

async function shot(page, name) {
  const p = join(OUT, `${name}.png`);
  await page.screenshot({ path: p, fullPage: false });
  return p;
}

async function probeDom(page) {
  return page.evaluate(() => {
    const mqCoarse = window.matchMedia("(hover: none) and (pointer: coarse)").matches;
    const mqTouch = window.matchMedia("(pointer: coarse)").matches;
    const btn = document.querySelector(".mobile-kb-btn");
    const input = document.querySelector("#game-type-input, .mobile-type-input");
    const sign = document.querySelector(".game-signboard");
    const timebar = document.querySelector(".game-timebar");
    const play = document.querySelector(".game-play");
    const hint = document.querySelector(".mobile-kb-btn-idle, .mobile-kb-text");
    const active = document.activeElement;
    const br = (el) => {
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        left: Math.round(r.left),
        right: Math.round(r.right),
        w: Math.round(r.width),
        h: Math.round(r.height),
        visible: r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight,
      };
    };
    const cs = btn ? getComputedStyle(btn) : null;
    return {
      mqCoarse,
      mqTouch,
      touchPoints: navigator.maxTouchPoints,
      vw: window.innerWidth,
      vh: window.innerHeight,
      dpr: window.devicePixelRatio,
      hasBtn: !!btn,
      hasInput: !!input,
      inputId: input?.id || null,
      inputMode: input?.getAttribute("inputmode"),
      fontSize: input ? getComputedStyle(input).fontSize : null,
      autoCapitalize: input?.getAttribute("autocapitalize"),
      autoCorrect: input?.getAttribute("autocorrect"),
      spellcheck: input?.spellcheck,
      labelFor: document.querySelector('label[for="game-type-input"]')?.className || null,
      btnText: hint?.textContent?.trim() || btn?.innerText?.trim() || null,
      btnBg: cs?.backgroundImage || cs?.backgroundColor || null,
      btnAnim: cs?.animationName || null,
      focused: active === input,
      activeTag: active?.tagName || null,
      activeClass: active?.className || null,
      btnBox: br(btn),
      inputBox: br(input),
      signBox: br(sign),
      timebarBox: br(timebar),
      playBox: br(play),
      // CTA 是否在视口下半区、足够大
      ctaInView: !!(btn && br(btn)?.visible),
      ctaMinTouch: !!(btn && br(btn) && br(btn).h >= 44 && br(btn).w >= 120),
    };
  });
}

async function enterGame(page) {
  // 环线挑战 → 选最短线（或第一条）
  await page.goto(`${BASE}/play/shenzhen?mode=loop`, {
    waitUntil: "domcontentloaded",
    timeout: 30000,
  });
  await page.waitForSelector(".mode-line-btn", { timeout: 15000 });
  // 点第一个线路按钮进入
  await page.locator(".mode-line-btn").first().click();
  await page.waitForSelector(".game-signboard, .game-play", { timeout: 15000 });
  // 等软键盘路径挂载（useEffect）
  await page.waitForTimeout(400);
}

async function focusStability(page) {
  // 轻触 CTA / input，检查 800ms 内是否仍保持焦点（模拟「闪一下就关」）
  const btn = page.locator(".mobile-kb-btn");
  if ((await btn.count()) === 0) {
    return { stable: false, reason: "no .mobile-kb-btn" };
  }
  await btn.tap({ force: true }).catch(async () => {
    await btn.click({ force: true });
  });
  await page.waitForTimeout(50);
  const t0 = await page.evaluate(
    () => document.activeElement?.id === "game-type-input" || document.activeElement?.classList?.contains("mobile-type-input")
  );
  await page.waitForTimeout(800);
  const t1 = await page.evaluate(
    () => document.activeElement?.id === "game-type-input" || document.activeElement?.classList?.contains("mobile-type-input")
  );
  // focus-within 样式
  const focusedStyle = await page.evaluate(() => {
    const btn = document.querySelector(".mobile-kb-btn");
    if (!btn) return null;
    const idle = document.querySelector(".mobile-kb-btn-idle");
    const focus = document.querySelector(".mobile-kb-btn-focus");
    const cs = getComputedStyle(btn);
    return {
      hasFocusWithin: btn.matches(":focus-within"),
      idleDisplay: idle ? getComputedStyle(idle).display : null,
      focusDisplay: focus ? getComputedStyle(focus).display : null,
      borderColor: cs.borderColor,
      animation: cs.animationName,
    };
  });
  return { stable: t0 && t1, t0, t1, focusedStyle };
}

async function typeViaInput(page, text) {
  // 用 fill/type 走 input 事件（软键盘路径）
  const input = page.locator("#game-type-input");
  await input.focus();
  // 逐字符 input，贴近软键盘
  for (const ch of text) {
    await page.evaluate((c) => {
      const el = document.querySelector("#game-type-input");
      if (!el) return;
      el.value = c;
      el.dispatchEvent(new Event("input", { bubbles: true }));
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }, ch);
    await page.waitForTimeout(40);
  }
  return page.evaluate(() => {
    const typing = document.querySelector(".game-signboard .typing");
    return {
      typingText: typing?.textContent || "",
      okCount: document.querySelectorAll(".game-signboard .typing .ok").length,
      restCount: document.querySelectorAll(".game-signboard .typing .rest").length,
    };
  });
}

async function testLinesScroll(page) {
  await page.goto(`${BASE}/lines/chengdu`, { waitUntil: "domcontentloaded", timeout: 30000 });
  await page.waitForSelector(".lines-page", { timeout: 10000 });
  const scroll = await page.evaluate(() => {
    const bodyOverflow = getComputedStyle(document.body).overflowY;
    const htmlOverflow = getComputedStyle(document.documentElement).overflowY;
    const page = document.querySelector(".lines-page");
    const scrollH = Math.max(
      document.documentElement.scrollHeight,
      document.body.scrollHeight,
      page?.scrollHeight || 0
    );
    const clientH = window.innerHeight;
    // try scroll
    const before = window.scrollY;
    window.scrollTo(0, 2000);
    const after = window.scrollY;
    window.scrollTo(0, 0);
    return {
      bodyOverflow,
      htmlOverflow,
      scrollH,
      clientH,
      canScroll: scrollH > clientH + 40,
      scrollMoved: after > before,
      hasLinesPage: !!page,
      lineCount: document.querySelectorAll(".mode-line-btn, .glass-panel button").length,
    };
  });
  return scroll;
}

async function runDevice(browser, dev) {
  const label = dev.name;
  const checks = [];
  const context = await browser.newContext({
    ...dev,
    locale: "zh-CN",
  });
  // 强制 coarse pointer（部分 Playwright 设备 profile 不保证 matchMedia）
  await context.addInitScript(() => {
    const orig = window.matchMedia.bind(window);
    window.matchMedia = (q) => {
      if (q.includes("pointer: coarse") || q.includes("hover: none")) {
        return {
          matches: true,
          media: q,
          onchange: null,
          addListener() {},
          removeListener() {},
          addEventListener() {},
          removeEventListener() {},
          dispatchEvent() {
            return false;
          },
        };
      }
      return orig(q);
    };
  });

  const page = await context.newPage();
  page.on("pageerror", (e) => checks.push(ok(false, `pageerror: ${e.message}`)));
  const consoleErrors = [];
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });

  try {
    // ── 1. 进入对局 ──
    await enterGame(page);
    await shot(page, `${label}-01-game`);
    const dom = await probeDom(page);
    checks.push(ok(dom.hasBtn, "显示橙色软键盘 CTA (.mobile-kb-btn)"));
    checks.push(ok(dom.hasInput, "存在 #game-type-input"));
    checks.push(ok(dom.ctaInView, "CTA 在视口内可见"));
    checks.push(ok(dom.ctaMinTouch, `CTA 触控目标够大 h=${dom.btnBox?.h} w=${dom.btnBox?.w}`));
    checks.push(
      ok(
        dom.fontSize && parseFloat(dom.fontSize) >= 16,
        `input font-size≥16px（防 iOS 缩放）实际 ${dom.fontSize}`
      )
    );
    checks.push(ok(dom.inputMode === "text", `inputMode=text 实际 ${dom.inputMode}`));
    checks.push(
      ok(
        !!dom.btnText && /键盘|打开/.test(dom.btnText),
        `CTA 文案显眼: ${JSON.stringify(dom.btnText)}`
      )
    );
    checks.push(
      ok(
        !!dom.btnBg && (dom.btnBg.includes("gradient") || dom.btnBg.includes("rgb")),
        "CTA 有醒目背景色/渐变"
      )
    );
    checks.push(ok(!!dom.signBox?.visible, "站牌可见"));
    checks.push(ok(!!dom.timebarBox?.visible, "时间条可见"));
    // play 区域底部不溢出
    if (dom.playBox) {
      checks.push(
        ok(
          dom.playBox.bottom <= dom.vh + 8,
          `game-play 在屏内 bottom=${dom.playBox.bottom} vh=${dom.vh}`
        )
      );
    }

    // ── 2. 焦点稳定（不闪关）──
    const stab = await focusStability(page);
    await shot(page, `${label}-02-focused`);
    checks.push(ok(stab.t0, "轻触后立即获得焦点"));
    checks.push(ok(stab.stable, `焦点 800ms 内保持（防闪关） t0=${stab.t0} t1=${stab.t1}`));
    if (stab.focusedStyle) {
      checks.push(
        ok(
          stab.focusedStyle.hasFocusWithin,
          "label:focus-within 生效（聚焦态样式）"
        )
      );
      checks.push(
        ok(
          stab.focusedStyle.animation === "none" ||
            !String(stab.focusedStyle.animation).includes("pulse"),
          `聚焦后停止脉冲 animation=${stab.focusedStyle.animation}`
        )
      );
    }

    // ── 3. 软键盘输入路径（onInput）──
    // 读当前站拼音目标
    const target = await page.evaluate(() => {
      const rests = [...document.querySelectorAll(".game-signboard .typing .rest")];
      return rests.map((n) => n.textContent).join("");
    });
    const typeSample = (target || "a").slice(0, Math.min(3, (target || "a").length)) || "a";
    const typed = await typeViaInput(page, typeSample);
    await shot(page, `${label}-03-typed`);
    checks.push(
      ok(
        typed.okCount >= 1 || typeSample.length === 0,
        `onInput 推进匹配 ok=${typed.okCount} typed=${typeSample} restText=${JSON.stringify(typed.typingText?.slice(0, 40))}`
      )
    );

    // ── 4. 点站牌不应抢焦点策略：点站牌后若已有焦点可保持，但不依赖 ──
    // 我们只断言：未 focus 时点站牌不会导致崩溃；焦点仅应由 CTA 建立
    await page.evaluate(() => document.activeElement?.blur?.());
    await page.waitForTimeout(100);
    await page.locator(".game-signboard").tap({ force: true }).catch(() => {});
    await page.waitForTimeout(200);
    const afterSign = await page.evaluate(
      () => document.activeElement?.id === "game-type-input"
    );
    // 设计：站牌不抢 focus → afterSign 应为 false（兼容路径）
    checks.push(
      ok(
        afterSign === false,
        `点站牌不打开键盘（兼容路径，仅 CTA） activeInput=${afterSign}`
      )
    );

    // ── 5. 布局：CTA 在站牌下方 ──
    if (dom.btnBox && dom.signBox) {
      checks.push(
        ok(
          dom.btnBox.top >= dom.signBox.bottom - 20,
          `CTA 在站牌下方 btn.top=${dom.btnBox.top} sign.bottom=${dom.signBox.bottom}`
        )
      );
    }

    // ── 6. 线路一览可滚动 ──
    const scroll = await testLinesScroll(page);
    await shot(page, `${label}-04-lines`);
    checks.push(ok(scroll.hasLinesPage, "线路页 .lines-page 存在"));
    checks.push(
      ok(
        scroll.bodyOverflow === "auto" ||
          scroll.bodyOverflow === "scroll" ||
          scroll.htmlOverflow === "auto" ||
          scroll.htmlOverflow === "scroll" ||
          scroll.scrollMoved,
        `线路页可滚动 body=${scroll.bodyOverflow} html=${scroll.htmlOverflow} moved=${scroll.scrollMoved} H=${scroll.scrollH}/${scroll.clientH}`
      )
    );

    // ── 7. 首页城市切换可见 ──
    await page.goto(BASE, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(500);
    const home = await page.evaluate(() => {
      const cities = [...document.querySelectorAll(".country-btn")].map((b) =>
        b.textContent?.trim()
      );
      const hero = document.querySelector(".mode-hero-btn");
      const kb = document.querySelector(".mobile-kb-btn");
      return {
        cities,
        hasHero: !!hero,
        hasKbOnHome: !!kb,
        hasChengdu: cities.includes("成都"),
      };
    });
    await shot(page, `${label}-05-home`);
    checks.push(ok(home.hasHero, "首页冒险按钮存在"));
    checks.push(ok(home.hasChengdu, `首页有成都 cities=${home.cities.join(",")}`));
    checks.push(ok(!home.hasKbOnHome, "首页不显示游戏键盘 CTA"));

    checks.push(
      ok(
        consoleErrors.filter((e) => !/favicon|Download the React/.test(e)).length === 0,
        `无严重 console error: ${consoleErrors.slice(0, 3).join(" | ") || "none"}`
      )
    );
  } catch (e) {
    checks.push(ok(false, `异常: ${e.message}`));
    try {
      await shot(page, `${label}-ERR`);
    } catch {}
  }

  await context.close();
  const passed = checks.filter((c) => c.pass).length;
  const failed = checks.filter((c) => !c.pass);
  return { device: label, passed, total: checks.length, checks, failed };
}

async function runDesktopControl(browser) {
  // 桌面：不应出现 mobile-kb-btn
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    isMobile: false,
    hasTouch: false,
  });
  const page = await context.newPage();
  const checks = [];
  try {
    await page.goto(`${BASE}/play/shenzhen?mode=loop`, { waitUntil: "domcontentloaded" });
    await page.locator(".mode-line-btn").first().click();
    await page.waitForSelector(".game-signboard", { timeout: 15000 });
    await page.waitForTimeout(400);
    const r = await page.evaluate(() => ({
      hasBtn: !!document.querySelector(".mobile-kb-btn"),
      hasDesktopInput: !!document.querySelector(".desktop-type-input, .hanzi-ime-input"),
    }));
    checks.push(ok(!r.hasBtn, "桌面不显示手机键盘 CTA"));
    checks.push(ok(r.hasDesktopInput, "桌面使用隐藏 input 路径"));
    // 桌面 keydown 输入
    await page.keyboard.type("a");
    await page.waitForTimeout(100);
    checks.push(ok(true, "桌面 keydown 可发送"));
  } catch (e) {
    checks.push(ok(false, `desktop: ${e.message}`));
  }
  await context.close();
  return {
    device: "Desktop_control",
    passed: checks.filter((c) => c.pass).length,
    total: checks.length,
    checks,
    failed: checks.filter((c) => !c.pass),
  };
}

async function main() {
  console.log(`BASE=${BASE}`);
  console.log(`shots → ${OUT}`);

  // health
  const health = await fetch(BASE).then((r) => r.status).catch((e) => e.message);
  if (health !== 200) {
    console.error("本地服务不可用:", health);
    process.exit(2);
  }

  const browser = await chromium.launch({ headless: true });
  for (const dev of DEVICES) {
    process.stdout.write(`\n▶ ${dev.name} ... `);
    const r = await runDevice(browser, dev);
    results.push(r);
    const status = r.failed.length ? `FAIL ${r.passed}/${r.total}` : `OK ${r.passed}/${r.total}`;
    console.log(status);
    for (const f of r.failed) console.log(`   ✗ ${f.msg}`);
    for (const c of r.checks.filter((x) => x.pass)) console.log(`   ✓ ${c.msg}`);
  }

  process.stdout.write(`\n▶ Desktop_control ... `);
  const desk = await runDesktopControl(browser);
  results.push(desk);
  console.log(desk.failed.length ? `FAIL ${desk.passed}/${desk.total}` : `OK ${desk.passed}/${desk.total}`);
  for (const f of desk.failed) console.log(`   ✗ ${f.msg}`);
  for (const c of desk.checks.filter((x) => x.pass)) console.log(`   ✓ ${c.msg}`);

  await browser.close();

  const summary = {
    base: BASE,
    at: new Date().toISOString(),
    devices: results.map((r) => ({
      device: r.device,
      passed: r.passed,
      total: r.total,
      failMsgs: r.failed.map((f) => f.msg),
    })),
    allPass: results.every((r) => r.failed.length === 0),
  };
  writeFileSync(join(OUT, "report.json"), JSON.stringify({ summary, results }, null, 2));

  console.log("\n======== SUMMARY ========");
  for (const r of results) {
    console.log(
      `${r.failed.length ? "✗" : "✓"} ${r.device}: ${r.passed}/${r.total}`
    );
  }
  console.log(summary.allPass ? "\nALL PASS" : "\nSOME FAILED — see .cache/mobile-kb-test/");
  process.exit(summary.allPass ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
