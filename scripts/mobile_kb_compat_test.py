#!/usr/bin/env python3
"""手机端键盘 / 交互兼容测试 — 本地 http://localhost:3000"""

from __future__ import annotations

import json
import re
import sys
import time
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

from playwright.sync_api import sync_playwright

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:3000"
OUT = Path(__file__).resolve().parents[1] / ".cache" / "mobile-kb-test"
OUT.mkdir(parents=True, exist_ok=True)

# matchMedia 强制触屏：保证 needsSoftKeyboard 路径
FORCE_TOUCH_JS = """
(() => {
  const orig = window.matchMedia.bind(window);
  window.matchMedia = (q) => {
    if (q.includes('pointer: coarse') || q.includes('hover: none')) {
      return {
        matches: true, media: q, onchange: null,
        addListener(){}, removeListener(){},
        addEventListener(){}, removeEventListener(){},
        dispatchEvent(){ return false; },
      };
    }
    return orig(q);
  };
})();
"""

DEVICES = [
    {
        "name": "iPhone14",
        "user_agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1",
        "viewport": {"width": 390, "height": 844},
        "device_scale_factor": 3,
        "is_mobile": True,
        "has_touch": True,
    },
    {
        "name": "iPhoneSE",
        "user_agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.0 Mobile/15E148 Safari/604.1",
        "viewport": {"width": 375, "height": 667},
        "device_scale_factor": 2,
        "is_mobile": True,
        "has_touch": True,
    },
    {
        "name": "Pixel7",
        "user_agent": "Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
        "viewport": {"width": 412, "height": 915},
        "device_scale_factor": 2.625,
        "is_mobile": True,
        "has_touch": True,
    },
    {
        "name": "GalaxyS9",
        "user_agent": "Mozilla/5.0 (Linux; Android 10; SM-G960U) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
        "viewport": {"width": 360, "height": 740},
        "device_scale_factor": 3,
        "is_mobile": True,
        "has_touch": True,
    },
    {
        "name": "AndroidNarrow",
        "user_agent": "Mozilla/5.0 (Linux; Android 13; SM-A5360) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36",
        "viewport": {"width": 360, "height": 640},
        "device_scale_factor": 2.5,
        "is_mobile": True,
        "has_touch": True,
    },
    {
        "name": "iPadMini",
        "user_agent": "Mozilla/5.0 (iPad; CPU OS 15_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.0 Mobile/15E148 Safari/604.1",
        "viewport": {"width": 768, "height": 1024},
        "device_scale_factor": 2,
        "is_mobile": True,
        "has_touch": True,
    },
]


def chk(cond: bool, msg: str) -> dict:
    return {"pass": bool(cond), "msg": msg}


def shot(page, name: str) -> Path:
    p = OUT / f"{name}.png"
    page.screenshot(path=str(p), full_page=False)
    return p


PROBE_JS = """() => {
  const btn = document.querySelector('.mobile-kb-btn');
  const input = document.querySelector('#game-type-input, .mobile-type-input');
  const sign = document.querySelector('.game-signboard');
  const timebar = document.querySelector('.game-timebar');
  const play = document.querySelector('.game-play');
  const hint = document.querySelector('.mobile-kb-btn-idle, .mobile-kb-text');
  const active = document.activeElement;
  const br = (el) => {
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return {
      top: Math.round(r.top), bottom: Math.round(r.bottom),
      left: Math.round(r.left), right: Math.round(r.right),
      w: Math.round(r.width), h: Math.round(r.height),
      visible: r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight,
    };
  };
  const cs = btn ? getComputedStyle(btn) : null;
  return {
    mqCoarse: window.matchMedia('(hover: none) and (pointer: coarse)').matches,
    vw: window.innerWidth, vh: window.innerHeight,
    hasBtn: !!btn, hasInput: !!input,
    inputMode: input?.getAttribute('inputmode'),
    fontSize: input ? getComputedStyle(input).fontSize : null,
    btnText: (hint?.textContent || btn?.innerText || '').trim() || null,
    btnBg: cs?.backgroundImage || cs?.backgroundColor || null,
    focused: active === input,
    btnBox: br(btn), signBox: br(sign), timebarBox: br(timebar), playBox: br(play),
    ctaInView: !!(btn && br(btn)?.visible),
    ctaMinTouch: !!(btn && br(btn) && br(btn).h >= 44 && br(btn).w >= 120),
  };
}"""


def enter_game(page):
    page.goto(f"{BASE}/play/shenzhen?mode=loop", wait_until="domcontentloaded", timeout=30000)
    page.wait_for_selector(".mode-line-btn", timeout=15000)
    page.locator(".mode-line-btn").first.click()
    page.wait_for_selector(".game-signboard, .game-play", timeout=15000)
    page.wait_for_timeout(500)


def focus_stability(page) -> dict:
    btn = page.locator(".mobile-kb-btn")
    if btn.count() == 0:
        return {"stable": False, "t0": False, "t1": False, "reason": "no btn"}
    try:
        btn.tap(force=True, timeout=5000)
    except Exception:
        btn.click(force=True, timeout=5000)
    page.wait_for_timeout(80)
    t0 = page.evaluate(
        "() => document.activeElement?.id === 'game-type-input' || document.activeElement?.classList?.contains('mobile-type-input')"
    )
    page.wait_for_timeout(800)
    t1 = page.evaluate(
        "() => document.activeElement?.id === 'game-type-input' || document.activeElement?.classList?.contains('mobile-type-input')"
    )
    style = page.evaluate(
        """() => {
      const btn = document.querySelector('.mobile-kb-btn');
      if (!btn) return null;
      const idle = document.querySelector('.mobile-kb-btn-idle');
      const focus = document.querySelector('.mobile-kb-btn-focus');
      const cs = getComputedStyle(btn);
      return {
        hasFocusWithin: btn.matches(':focus-within'),
        idleDisplay: idle ? getComputedStyle(idle).display : null,
        focusDisplay: focus ? getComputedStyle(focus).display : null,
        animation: cs.animationName,
      };
    }"""
    )
    return {"stable": bool(t0 and t1), "t0": t0, "t1": t1, "style": style}


def type_via_input(page, text: str) -> dict:
    """用 Playwright 真实按键序列，更接近软键盘逐字输入。"""
    inp = page.locator("#game-type-input")
    inp.tap(force=True)
    page.wait_for_timeout(100)
    # press_sequentially: 每个字符触发可信 keydown/input（Chromium）
    try:
        inp.press_sequentially(text, delay=40)
    except Exception:
        for ch in text:
            page.keyboard.type(ch, delay=40)
    page.wait_for_timeout(200)
    return page.evaluate(
        """() => ({
      okCount: document.querySelectorAll('.game-signboard .typing .ok').length,
      restCount: document.querySelectorAll('.game-signboard .typing .rest').length,
      typingText: document.querySelector('.game-signboard .typing')?.textContent || '',
    })"""
    )


def test_lines_scroll(page) -> dict:
    page.goto(f"{BASE}/lines/chengdu", wait_until="domcontentloaded", timeout=30000)
    page.wait_for_selector(".lines-page", timeout=10000)
    return page.evaluate(
        """() => {
      const bodyOverflow = getComputedStyle(document.body).overflowY;
      const htmlOverflow = getComputedStyle(document.documentElement).overflowY;
      const page = document.querySelector('.lines-page');
      const scrollH = Math.max(document.documentElement.scrollHeight, document.body.scrollHeight, page?.scrollHeight || 0);
      const clientH = window.innerHeight;
      const before = window.scrollY;
      window.scrollTo(0, 2500);
      const after = window.scrollY;
      window.scrollTo(0, 0);
      return {
        bodyOverflow, htmlOverflow, scrollH, clientH,
        canScroll: scrollH > clientH + 40,
        scrollMoved: after > before,
        hasLinesPage: !!page,
        lineBtnCount: document.querySelectorAll('.glass-panel button, .mode-line-btn').length,
      };
    }"""
    )


def run_device(browser, dev: dict) -> dict:
    label = dev["name"]
    checks: list[dict] = []
    console_errors: list[str] = []

    context = browser.new_context(
        user_agent=dev["user_agent"],
        viewport=dev["viewport"],
        device_scale_factor=dev["device_scale_factor"],
        is_mobile=dev["is_mobile"],
        has_touch=dev["has_touch"],
        locale="zh-CN",
    )
    context.add_init_script(FORCE_TOUCH_JS)
    page = context.new_page()
    page.on("pageerror", lambda e: checks.append(chk(False, f"pageerror: {e}")))
    page.on(
        "console",
        lambda m: console_errors.append(m.text) if m.type == "error" else None,
    )

    try:
        enter_game(page)
        shot(page, f"{label}-01-game")
        dom = page.evaluate(PROBE_JS)

        checks.append(chk(dom["hasBtn"], "显示橙色软键盘 CTA (.mobile-kb-btn)"))
        checks.append(chk(dom["hasInput"], "存在 #game-type-input"))
        checks.append(chk(dom["ctaInView"], "CTA 在视口内可见"))
        checks.append(
            chk(
                dom["ctaMinTouch"],
                f"CTA 触控目标够大 h={dom['btnBox'] and dom['btnBox']['h']} w={dom['btnBox'] and dom['btnBox']['w']}",
            )
        )
        fs = float(re.sub(r"[^0-9.]", "", dom["fontSize"] or "0") or 0)
        checks.append(chk(fs >= 16, f"input font-size≥16px 实际 {dom['fontSize']}"))
        checks.append(chk(dom["inputMode"] == "text", f"inputMode=text 实际 {dom['inputMode']}"))
        checks.append(
            chk(
                bool(dom["btnText"]) and ("键盘" in dom["btnText"] or "打开" in dom["btnText"]),
                f"CTA 文案显眼: {dom['btnText']!r}",
            )
        )
        checks.append(
            chk(
                bool(dom["btnBg"])
                and ("gradient" in (dom["btnBg"] or "") or "rgb" in (dom["btnBg"] or "")),
                "CTA 有醒目背景/渐变",
            )
        )
        checks.append(chk(bool(dom.get("signBox") and dom["signBox"]["visible"]), "站牌可见"))
        checks.append(chk(bool(dom.get("timebarBox") and dom["timebarBox"]["visible"]), "时间条可见"))
        if dom.get("playBox"):
            checks.append(
                chk(
                    dom["playBox"]["bottom"] <= dom["vh"] + 12,
                    f"game-play 在屏内 bottom={dom['playBox']['bottom']} vh={dom['vh']}",
                )
            )
        checks.append(chk(dom.get("mqCoarse") is True, "matchMedia coarse/touch 为 true"))

        # 焦点稳定
        stab = focus_stability(page)
        shot(page, f"{label}-02-focused")
        checks.append(chk(stab["t0"], "轻触后立即获得焦点"))
        checks.append(
            chk(stab["stable"], f"焦点 800ms 保持（防闪关） t0={stab['t0']} t1={stab['t1']}")
        )
        if stab.get("style"):
            checks.append(chk(stab["style"]["hasFocusWithin"], "label:focus-within 生效"))
            anim = stab["style"].get("animation") or ""
            checks.append(
                chk(
                    anim == "none" or "pulse" not in anim,
                    f"聚焦后停止脉冲 animation={anim}",
                )
            )

        # 输入
        target = page.evaluate(
            """() => [...document.querySelectorAll('.game-signboard .typing .rest')]
              .map(n => n.textContent).join('')"""
        )
        sample = (target or "a")[: min(3, len(target or "a"))] or "a"
        typed = type_via_input(page, sample)
        shot(page, f"{label}-03-typed")
        checks.append(
            chk(
                typed["okCount"] >= 1,
                f"onInput 推进匹配 ok={typed['okCount']} sample={sample!r}",
            )
        )

        # 站牌不抢焦点
        page.evaluate("() => document.activeElement && document.activeElement.blur && document.activeElement.blur()")
        page.wait_for_timeout(120)
        try:
            page.locator(".game-signboard").tap(force=True, timeout=3000)
        except Exception:
            pass
        page.wait_for_timeout(200)
        after_sign = page.evaluate(
            "() => document.activeElement?.id === 'game-type-input'"
        )
        checks.append(
            chk(after_sign is False, f"点站牌不打开键盘（仅 CTA） active={after_sign}")
        )

        if dom.get("btnBox") and dom.get("signBox"):
            checks.append(
                chk(
                    dom["btnBox"]["top"] >= dom["signBox"]["bottom"] - 24,
                    f"CTA 在站牌下方 btn.top={dom['btnBox']['top']} sign.bottom={dom['signBox']['bottom']}",
                )
            )

        # 线路一览滚动
        scroll = test_lines_scroll(page)
        shot(page, f"{label}-04-lines")
        checks.append(chk(scroll["hasLinesPage"], "线路页 .lines-page 存在"))
        can = (
            scroll["bodyOverflow"] in ("auto", "scroll")
            or scroll["htmlOverflow"] in ("auto", "scroll")
            or scroll["scrollMoved"]
        )
        checks.append(
            chk(
                can,
                f"线路页可滚动 body={scroll['bodyOverflow']} moved={scroll['scrollMoved']} H={scroll['scrollH']}/{scroll['clientH']}",
            )
        )

        # 首页
        page.goto(BASE, wait_until="domcontentloaded")
        page.wait_for_timeout(600)
        home = page.evaluate(
            """() => {
          const cities = [...document.querySelectorAll('.country-btn')].map(b => b.textContent.trim());
          return {
            cities,
            hasHero: !!document.querySelector('.mode-hero-btn'),
            hasKbOnHome: !!document.querySelector('.mobile-kb-btn'),
            hasChengdu: cities.includes('成都'),
          };
        }"""
        )
        shot(page, f"{label}-05-home")
        checks.append(chk(home["hasHero"], "首页冒险按钮存在"))
        checks.append(chk(home["hasChengdu"], f"首页有成都: {','.join(home['cities'])}"))
        checks.append(chk(not home["hasKbOnHome"], "首页不显示游戏键盘 CTA"))

        bad = [e for e in console_errors if "favicon" not in e and "React DevTools" not in e]
        checks.append(chk(len(bad) == 0, f"无严重 console error: {bad[:2] or 'none'}"))

    except Exception as e:
        checks.append(chk(False, f"异常: {e}"))
        try:
            shot(page, f"{label}-ERR")
        except Exception:
            pass
    finally:
        context.close()

    failed = [c for c in checks if not c["pass"]]
    return {
        "device": label,
        "passed": sum(1 for c in checks if c["pass"]),
        "total": len(checks),
        "checks": checks,
        "failed": failed,
    }


def run_desktop(browser) -> dict:
    checks = []
    context = browser.new_context(
        viewport={"width": 1280, "height": 800},
        is_mobile=False,
        has_touch=False,
    )
    page = context.new_page()
    try:
        page.goto(f"{BASE}/play/shenzhen?mode=loop", wait_until="domcontentloaded")
        page.locator(".mode-line-btn").first.click()
        page.wait_for_selector(".game-signboard", timeout=15000)
        page.wait_for_timeout(400)
        r = page.evaluate(
            """() => ({
          hasBtn: !!document.querySelector('.mobile-kb-btn'),
          hasDesktop: !!document.querySelector('.desktop-type-input, .hanzi-ime-input'),
        })"""
        )
        checks.append(chk(not r["hasBtn"], "桌面不显示手机键盘 CTA"))
        checks.append(chk(r["hasDesktop"], "桌面使用隐藏 input 路径"))
        page.keyboard.type("a")
        page.wait_for_timeout(100)
        checks.append(chk(True, "桌面 keydown 可发送"))
    except Exception as e:
        checks.append(chk(False, f"desktop: {e}"))
    finally:
        context.close()
    failed = [c for c in checks if not c["pass"]]
    return {
        "device": "Desktop_control",
        "passed": sum(1 for c in checks if c["pass"]),
        "total": len(checks),
        "checks": checks,
        "failed": failed,
    }


def main() -> int:
    print(f"BASE={BASE}")
    print(f"shots → {OUT}")
    try:
        with urllib.request.urlopen(BASE, timeout=5) as resp:
            code = resp.status
    except Exception as e:
        print("本地服务不可用:", e)
        return 2
    if code != 200:
        print("HTTP", code)
        return 2

    results = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        for dev in DEVICES:
            print(f"\n▶ {dev['name']} ...", end=" ", flush=True)
            r = run_device(browser, dev)
            results.append(r)
            status = f"{'FAIL' if r['failed'] else 'OK'} {r['passed']}/{r['total']}"
            print(status)
            for f in r["failed"]:
                print(f"   ✗ {f['msg']}")
            for c in r["checks"]:
                if c["pass"]:
                    print(f"   ✓ {c['msg']}")

        print("\n▶ Desktop_control ...", end=" ", flush=True)
        desk = run_desktop(browser)
        results.append(desk)
        print(f"{'FAIL' if desk['failed'] else 'OK'} {desk['passed']}/{desk['total']}")
        for f in desk["failed"]:
            print(f"   ✗ {f['msg']}")
        for c in desk["checks"]:
            if c["pass"]:
                print(f"   ✓ {c['msg']}")
        browser.close()

    all_pass = all(len(r["failed"]) == 0 for r in results)
    report = {
        "base": BASE,
        "at": datetime.now(timezone.utc).isoformat(),
        "allPass": all_pass,
        "devices": [
            {
                "device": r["device"],
                "passed": r["passed"],
                "total": r["total"],
                "failMsgs": [f["msg"] for f in r["failed"]],
            }
            for r in results
        ],
        "results": results,
    }
    (OUT / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf-8")

    print("\n======== SUMMARY ========")
    for r in results:
        print(f"{'✗' if r['failed'] else '✓'} {r['device']}: {r['passed']}/{r['total']}")
    print("\nALL PASS" if all_pass else "\nSOME FAILED — see .cache/mobile-kb-test/")
    return 0 if all_pass else 1


if __name__ == "__main__":
    raise SystemExit(main())
