// Run against a local static export. Playwright is supplied by the test environment.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { join } from "node:path";
import { createServer } from "node:http";
import { mkdirSync } from "node:fs";

const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");
const { lines } = require("../src/data/shenzhen-metro.json");
const origin = "http://127.0.0.1:47328";
const output = process.env.SCREENSHOT_DIR || "docs/screenshots/upgrade-v2";
mkdirSync(output, { recursive: true });
const serve = require("next/dist/compiled/serve-handler");
const server = createServer((request, response) => serve(request, response, { public: "out" }));
await new Promise(resolve => server.listen(47328, "127.0.0.1", resolve));
const browser = await chromium.launch();
const errors = [];

async function verify(mobile) {
  const viewport = mobile ? { width: 390, height: 844 } : { width: 1440, height: 900 };
  const page = await browser.newPage({
    ...(mobile ? devices["iPhone 14"] : {}),
    viewport, deviceScaleFactor: 1, reducedMotion: mobile ? "reduce" : "no-preference",
  });
  page.setDefaultTimeout(6000);
  const api = [];
  page.on("pageerror", error => errors.push(error.message));
  page.on("console", message => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      return route.fulfill({ contentType: url.pathname.endsWith(".js") ? "text/javascript" : "text/css", body: "" });
    }
    if (url.pathname.startsWith("/api/")) {
      api.push(url.pathname);
      url.port = "47329";
      return route.fetch({ url: url.href }).then(response => route.fulfill({ response }));
    }
    return route.continue();
  });
  const button = name => page.getByRole("button", { name });
  const play = origin + "/play/shenzhen/?mode=adventure";
  const profile = () => page.evaluate(() => JSON.parse(localStorage.getItem("subway-typing:unlocked")));
  const check = async (state, save = false) => {
    await page.waitForTimeout(330);
    const layout = await page.evaluate(() => {
      const containers = [...document.querySelectorAll(
        "html,body,.route-setup-content,.route-setup-shell,.transfer-planner,.result-overlay,.share-card,.game-signboard,.game-ticket,.typing"
      )];
      return containers.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.className || el.tagName);
    });
    assert.deepEqual(layout, [], state + " overflow " + layout);
    assert.equal(await page.locator("html").getAttribute("data-theme"),
      state.includes("review") || state === "drill-finish" ? "night" : "day");
    if (save) await page.screenshot({ path: join(output, state + ".png") });
    if (process.env.CHECK_CONTRAST) {
      await page.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
      const issues = await page.evaluate(async () => {
        const { violations } = await window.axe.run({ runOnly: ["color-contrast", "button-name", "label"] });
        return violations.flatMap(item => item.nodes.map(node => [node.target.join(" "), node.failureSummary]));
      });
      if (issues.length) errors.push({ state, issues });
    }
    console.log(viewport.width, state, "overflow=0");
  };
  const typeStation = async (name, delay = 10, wrong = false) => {
    const station = lines.flatMap(line => line.stations).find(stop => stop.name === name);
    assert.equal(await page.locator(".game-signboard .name").innerText(), name);
    const index = wrong && name === "国展南" ? 1 : 0;
    if (index) await page.keyboard.type(station.pinyin.slice(0, index), { delay });
    if (wrong) await page.keyboard.type(station.pinyin[index] === "z" ? "x" : "z");
    await page.keyboard.type(station.pinyin.slice(index), { delay });
  };

  await page.goto(play);
  await button("跨线换乘").click();
  await page.getByLabel("起点站").fill("luohu");
  await button(/^罗湖$/).click();
  await page.getByLabel("终点站").fill("田贝");
  await page.getByText("共 6 站 · 换乘 1 次").waitFor();
  await button("交换起终点").click();
  assert.equal(await page.getByLabel("起点站").inputValue(), "田贝");
  await button("交换起终点").click();
  await check(mobile ? "mobile-plan" : "transfer-plan", true);
  await button("准备出发").click();
  await button("开始").click();
  const current = page.locator('[data-route-current="true"]');
  assert.equal(await current.getAttribute("data-line-id"), "1");
  await typeStation("罗湖", 135);
  await typeStation("国贸", 135);
  await page.getByText("到站换乘 3号线").waitFor();
  assert.equal(await page.locator("[data-interchange]").getAttribute("data-interchange"), "老街");
  const first = await current.locator("path").last().getAttribute("d");
  await typeStation("老街", 135);
  await page.getByText("老街换乘 · 3号线").waitFor();
  assert.equal(await current.getAttribute("data-line-id"), "3");
  assert.notEqual(await current.locator("path").last().getAttribute("d"), first);
  await page.keyboard.type("sha", { delay: 135 });
  await check(mobile ? "mobile-ride" : "transfer-ride", true);
  await page.getByLabel("夜", { exact: true }).click();
  await page.waitForSelector('html[data-theme="night"]');
  await page.getByLabel("昼", { exact: true }).click();
  await page.locator(".game-signboard").click();
  if (mobile) await page.locator(".mobile-kb-btn").tap();
  await page.keyboard.type("ibu");
  await typeStation("翠竹");
  await typeStation("田贝");
  await page.locator(".ride-review").waitFor();
  assert.equal(await page.locator(".speed-chart li").count(), 6);
  assert.deepEqual((await profile()).lines, {});
  assert.equal(await button("发到排行榜").count(), 0);
  await check("transfer-finish");
  assert.equal((await profile()).cities.shenzhen.stations, 6);

  await page.evaluate(() => localStorage.setItem("subway-typing:theme", "night"));
  const regular = async (delay, errorsAt) => {
    await page.reload();
    await button(/20号线/).click();
    await button("始发站出发").click();
    await button("开始").click();
    for (const [i, stop] of lines.find(line => line.id === "20").stations.entries()) {
      await typeStation(stop.name, delay + (i === 2 ? 75 : i * 3), errorsAt.includes(i));
    }
    await page.locator(".ride-review").waitFor();
    return (await profile()).lines["shenzhen:20"];
  };
  const before = await regular(161, []);
  const after = await regular(106, [0, 1, 4]);
  assert.ok(after.bestWpm > before.bestWpm);
  assert.equal(after.completions, 2);
  assert.equal(after.stations, 10);
  await page.getByText(new RegExp("\\+" + (after.bestWpm - before.bestWpm) + " 字/分")).waitFor();
  assert.equal(await page.locator(".speed-chart li").count(), 5);
  for (const label of ["最快", "最慢", "易错键", "声韵母", "易错站"]) {
    await page.getByText(label, { exact: true }).waitFor();
  }
  await check(mobile ? "mobile-review" : "night-review", true);
  await button("专练易错站").click();
  await page.locator(".game-signboard").waitFor();
  assert.equal(await button("开始").count(), 0);
  assert.equal(await page.evaluate(() => document.activeElement.tagName), "INPUT");
  const count = Number((await page.locator(".game-ticket-line").innerText()).match(/\/ (\d+) 站/)[1]);
  const drilled = [];
  for (let i = 0; i < count; i++) {
    const name = await page.locator(".game-signboard .name").innerText();
    drilled.push(name);
    await typeStation(name, 20);
  }
  await page.locator(".ride-review").waitFor();
  assert.ok(["机场北", "国展南", "会展城"].every(name => drilled.includes(name)));
  assert.deepEqual((await profile()).lines["shenzhen:20"], after);
  assert.deepEqual(api, []);
  await check("drill-finish");
  await page.evaluate(() => localStorage.setItem("subway-typing:theme", "day"));
  await page.reload();
  await page.getByText(`PB ${after.bestWpm} 字/分`).waitFor();
  assert.ok((await profile()).unlockedLines.includes("shenzhen:20"));
  assert.equal((await profile()).cities.shenzhen.completions, 4);
  await page.locator(".adventure-line-card.is-cleared").scrollIntoViewIfNeeded();
  await check("shenzhen-progress");
  if (!mobile) {
    await page.goto(origin + "/play/shijiazhuang/?mode=adventure");
    await button(/2号线/).click();
    await button("始发站出发").click();
    await button("开始").click();
    const city = require("../src/data/shijiazhuang-metro.json");
    for (const station of city.lines.find(line => line.id === "2").stations) {
      await page.keyboard.type(station.pinyin, { delay: 115 });
    }
    await button("发到排行榜").waitFor();
    await page.reload();
    await page.getByText(/已打卡 1 \/ 3 条线路/).waitFor();
    await check("line-progress", true);
    assert.deepEqual((await profile()).lines["shenzhen:20"], after);
    assert.deepEqual(api, ["/api/leaderboard/v1/runs"]);
    api.length = 0;
  }
  page.once("dialog", dialog => dialog.accept());
  await button("清空本地记录").click();
  assert.equal(await profile(), null);
  await page.reload();
  await button("跨线换乘").waitFor();
  assert.equal(await page.locator(".line-progress").count(), 0);
  await page.goto(origin + "/play/shenzhen/?mode=loop");
  await button(/20号线/).click();
  await button("开始").click();
  for (const stop of lines.find(line => line.id === "20").stations) await typeStation(stop.name);
  await button("发到排行榜").waitFor();
  assert.deepEqual(api, ["/api/leaderboard/v1/runs"]);
  await check("ranked-loop");
  console.log({ viewport, before, after, drilled, api });
  await page.close();
}

try {
  await verify(false);
  await verify(true);
  assert.deepEqual(errors, []);
} finally {
  if (errors.length) console.error(JSON.stringify(errors, null, 2));
  await browser.close();
  server.close();
}
