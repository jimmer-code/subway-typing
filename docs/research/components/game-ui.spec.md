# GameUI Specification

> Historical visual reverse-engineering spec. It is not the current implementation contract. Use the [maintainer guide](../../MAINTAINER_GUIDE.md) for current product behavior.

## Overview
- Target file: `src/components/TypingGame.tsx` (rewrite)
- Screenshot: `docs/design-references/game-playing.png` (day), `docs/design-references/game-night.png` (night)
- Interaction model: keyboard input driven with real-time visual feedback

## Page Topology (from game DOM extraction)

The game screen has these layers:
1. **Volume slider + Theme toggle** (same fixed elements as home, top-right)
2. **Game scene** (fills entire viewport)
   - Left panel: station info + line map image
   - Center: typing display (station name in kana, romaji input display)
   - Top bar: mode name, timer, WPM counter
   - Bottom: next station preview, line indicator

## Game Scene Layout

### Top Bar
- Mode name (e.g. "山手線耐久" / "环线挑战"): top-left, font-display, 900 weight
- Line name (e.g. "JR山手線" / "1号线"): below mode name, smaller
- Timer: "のこり 58秒" (remaining 58s): prominent, top-center or right
- WPM display: "0 WPM": prominent
- Station count: "0 周（0 駅到達）" / "0站到达": smaller text
- Exit button: "スタート画面へ戻る（ESC）" / "返回首页(ESC)": bottom-left

### Station Display (center)
- **Current station name** (Chinese characters): very large, bold, font-display
  - color: var(--text)
- **Current station romaji/kana**: below station name
  - Typed portion: highlighted (color accent or brightness)
  - Untyped portion: dimmed
  - Error characters: red
  - Cursor: blinking
- **Location info**: below (e.g. "東京都豊島区" → for Shenzhen: line name or district)
- **Next station preview**: shows next station name + romaji with arrow

### Line Map
- Image showing the metro line route with stations
- Current position highlighted
- This could be a simplified SVG path with dots for stations

### Visual Feedback During Typing
- **Correct character**: char pops in with scale animation, turns accent color
- **Wrong character**: red color, shake animation on the station display
- **Station complete**: brief checkmark animation, then slide transition to next station
- **Timer warning**: when ≤10 seconds, timer pulses red

## Computed Styles (from live extraction)

### Main game container
- Fills viewport (1440x900 at desktop)
- background: var(--scene-bg)
- overflow: hidden
- position: relative

### Station name display
- font-family: var(--font-display)
- font-weight: 900
- font-size: ~64-80px (very large)
- color: var(--text)
- text-align: center

### Romaji typing display
- font-family: "Space Mono", monospace
- font-size: ~48-56px
- font-weight: 700
- letter-spacing: 0.02em
- Typed chars: color accent (line color or #4f93e0 blue)
- Untyped chars: color var(--text-muted), opacity ~0.5
- Error chars: color #ef3535 (red)

### Timer
- font-family: var(--font-display)
- font-weight: 900
- font-size: ~32-40px
- tabular-nums
- Warning state (≤10s): color #ef3535, pulse animation

### WPM counter
- font-size: ~24-32px
- font-weight: 900
- color: var(--text)
- "WPM" label: smaller, var(--text-muted)

### Next station preview
- font-size: ~16-20px
- Next station name: font-weight: 700
- Next station romaji: font-weight: 400, color var(--text-muted)
- Arrow "→": between current and next

### Exit button
- font-size: 12px
- color: var(--text-muted)
- background: transparent or var(--surface-soft)
- border: 1px solid var(--surface-border)
- border-radius: 999px
- padding: 6px 12px
- cursor: pointer

## Animations

### Station transition (when station is completed)
1. Current station name slides up and fades out (station-exit animation, 0.3s)
2. Next station name slides up from below and fades in (station-enter animation, 0.3s)
3. Romaji display resets with a quick fade

### Character input feedback
- Each correctly typed character: char-pop animation (0.15s, scale 0.8→1.15→1)
- Wrong character: error-flash on the display area + shake on the station name

### Timer pulse (last 10 seconds)
- Timer text pulses (scale 1→1.05→1, 1s infinite)
- Color changes to #ef3535

## Game Result Screen
When game ends (time up or all stations completed):
- Large grade letter (S/A/B/C/D) with color:
  - S: #f2c574 (gold)
  - A: #00ab39 (green)
  - B: #4f93e0 (blue)
  - C: #9f7aea (purple)
  - D: #ef3535 (red)
- Score number: large, gradient text
- Stats grid (3 columns): WPM, Accuracy, Stations completed
- Buttons: "再来一局" (retry) and "返回首页" (back to home)

## Responsive Behavior
- Desktop (1440px): full layout as described
- Tablet (768px): station name smaller, dock buttons wrap
- Mobile (390px): single column, smaller text, touch keyboard support

## Chinese Localization
- Mode names: 环线挑战, 冒险模式, etc.
- Timer: "剩余 58秒"
- Station count: "0站到达"
- Exit: "返回首页 (ESC)"
- WPM: "WPM" (keep English)
- Next: next station name in Chinese + pinyin
