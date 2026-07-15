# HomePage Specification

> Historical visual reverse-engineering spec. It contains reference-site features that were intentionally not adopted. Use the [maintainer guide](../../MAINTAINER_GUIDE.md) for current product behavior.

## Overview
- Target file: `src/app/page.tsx` (rewrite)
- Screenshot: `docs/design-references/home-1440.png` (day), `docs/design-references/home-night.png` (night)
- Interaction model: static with toggle states (theme, input method, city)

## Design System (from densyatyping.com exact extraction)

### CSS Variables (Day theme)
```css
--scene-bg: #fff;
--map-bg: #f7f7f5;
--surface: #fff;
--surface-soft: #f4f6f8;
--surface-border: #e2e6ea;
--text: #111;
--text-soft: #5f6b78;
--text-muted: #8b98a6;
--station-dot: #c4c4c4;
--train-car: #1f2937;
--train-window: #cfe8ff;
```

### CSS Variables (Night theme)
```css
--scene-bg: #07111f;
--map-bg: #091421;
--surface: #111d2b;
--surface-soft: #172536;
--surface-border: #2b3c50;
--text: #edf4fb;
--text-soft: #b7c5d4;
--text-muted: #8799ad;
--station-dot: #718196;
--train-car: #d7dde5;
--train-window: #ffd98a;
```

### Fonts
- Display: "Zen Kaku Gothic New", "Noto Sans JP", sans-serif (weights: 700, 900)
- Body: system-ui, sans-serif
- Mono: "Space Mono", monospace (weights: 400, 700)

## Layout Structure

### Root: `<main>` with `--kbd-inset: 0px`
- position: relative (fixed children overlay)
- Contains: volume-slider (fixed top-right), theme-toggle (fixed top-right below slider), reveal-bg (fixed z-0), home-layer (relative z-1)

### Volume Slider (fixed, top: 16px, right: 16px, z-index: 5)
- display: flex, align-items: center, gap: 8px
- padding: 6px 14px, border-radius: 999px
- background: rgba(17,17,17,0.72)
- box-shadow: 0 2px 8px rgba(0,0,0,0.2)
- Contains: disclosure button (caret), mute button, range input

### Theme Toggle (fixed, top: 68px, right: 16px, z-index: 4)
- display: flex, gap: 4px, padding: 5px
- border-radius: 999px
- background: rgba(17,17,17,0.72)
- box-shadow: 0 2px 8px rgba(0,0,0,0.2)
- Two buttons: day (sun icon) and night (moon icon), 24x24px circles
- Active button: background rgba(255,255,255,0.18), color rgba(255,255,255,0.95)
- Inactive: color rgba(255,255,255,0.5)

### Reveal Background (fixed, z-index: 0)
- Canvas element for animated background (train map illustration)
- Reveal fade overlay: radial-gradient + linear-gradient

### Home Layer (relative, z-index: 1)
- Contains: .home section (fixed, full viewport 1440x900, overflow: hidden)

### Home Section
- font-family: var(--font-display)
- color: var(--text)
- overflow: hidden
- position: fixed, fills viewport

### Top Tools (fixed, top: 22px, left: 30px, z-index: 4)
- display: flex, align-items: center, gap: 10px
- Contains: auth button (Google login) and stamp-book button

#### Auth Button
- padding: 8px 16px, border-radius: 999px
- font-size: 13px, font-weight: 700
- border: 1px solid var(--surface-border)
- background: var(--surface), color: var(--text)

#### Stamp Button
- padding: 8px 14px, border-radius: 999px
- font-size: 12px, font-weight: 900
- color: #f2c574, background: rgba(54,38,23,0.76)
- border: 1px solid rgba(239,173,72,0.42)
- backdrop-filter: blur(6px)

### Hero (absolute, top: 86px, left: 30px, z-index: 3)
- Contains: country-switch, title, lead text

#### Country Switch
- display: inline-flex, padding: 3px, border-radius: 999px
- background: rgba(255,255,255,0.72)
- border: 1px solid rgba(110,124,145,0.32)
- backdrop-filter: blur(8px)
- margin-bottom: 12px
- Buttons: 13px, 700 weight, font-display
- Active: background var(--text), color var(--surface)
- Inactive: color var(--text-soft)

#### Title (h1)
- font-size: 58px, font-weight: 900
- font-family: var(--font-display)
- line-height: 58px, letter-spacing: 2.32px
- color: var(--text)
- Contains `<em>` for accent part

#### Lead Text
- font-size: 12.5px, line-height: 21.25px
- color: var(--text-soft) (#5f6b78)
- max-width: 380px, margin-top: 12px

### Dock (absolute, bottom: 34px, centered, z-index: 3)
- display: flex, flex-direction: column, align-items: center
- width: 760px
- Contains: dock-main

#### Dock Main
- display: flex, flex-direction: column, align-items: center
- width: 760px
- Contains: input-method toggles, mode-hero button, sub-btns, legal-links

#### Input Method Section
- Two groups side by side: "入力方式" (input method toggle) and "表示言語" (language select)
- Label: 11px, 700, font-display, color: var(--text-muted)
- Toggle: 142px wide, 31px tall, padding 2px
  - background: rgba(19,26,36,0.7)
  - border: 1px solid rgba(255,255,255,0.12)
  - border-radius: 999px
  - Options: 12px, 700 weight, font-display
  - Active option: background var(--surface), color var(--text), box-shadow

#### Mode Hero Button (アドベンチャーモード)
- display: flex, flex-direction: column, align-items: center, gap: 4px
- padding: 20px 24px, width: 760px
- border-radius: 16px
- font-family: Arial, font-size: 13.33px
- color: #fff
- background: linear-gradient(135deg, #5b3fae, #9a6bd6)
- box-shadow: 0 10px 30px rgba(91,63,174,0.45)
- transition: 0.16s, cursor: pointer
- Contains: title (bold) and subtitle (smaller, muted white)

#### Sub Buttons Row
- display: flex, justify-content: center, gap: 6px, margin-top: 8px
- Each button:
  - display: flex, align-items: center, gap: 6px
  - padding: 8px 11px, border-radius: 999px
  - font-size: 11.5px, font-weight: 700, font-family: Arial
  - color: #fff
  - background: linear-gradient(135deg, #286e46, #6ed296)
  - backdrop-filter: blur(6px)
  - transition: 0.14s, cursor: pointer
  - Disabled: muted colors, lock icon
- Buttons: Loop mode, Random mode, Section mode, Full-line mode, Japan traverse, Stats

#### Legal Links
- display: flex, justify-content: center, gap: 14px, margin-top: 14px
- font-size: 11px, color: var(--text-muted)
- Links: 遊び方, タイピングガイド, サイト概要, etc.

## Chinese Localization
- Title: 地铁<em>打字</em> (accent on 打字)
- Lead: 全国地铁站名打字练习网站。支持全拼和双拼，多种游戏模式，在模拟乘坐地铁的过程中提升打字速度。
- Country switch: 深圳 / (future cities)
- Mode hero: 冒险模式
- Sub buttons: 环线挑战, 随机模式, 区间指定, 一线贯通, 统计
- Input method: 全拼 / 双拼
- Auth: 登录
- Legal: 玩法说明, 打字指南, 关于, 隐私政策, 使用条款, 联系我们
