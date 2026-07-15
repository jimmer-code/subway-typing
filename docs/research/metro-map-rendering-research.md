# Metro Map Rendering Research

> Historical research: implementation plans and deployment assumptions in this document may be obsolete. Use the [maintainer guide](../MAINTAINER_GUIDE.md) as the current source of truth.

## Context

- **Project**: `subway-typing` — a typing game where the metro map is the animated background
- **Data**: Shenzhen Metro, 17 lines, ~400 stations (with transfer duplicates), ~750 line segments
- **Stack**: Next.js 16, React 19, Tailwind 4
- **Reference**: densyatyping.com (already analyzed — see findings below)
- **Deployment**: Korean server, Chinese users

---

## 1. SVG vs Canvas vs Static Image

### Verdict: **SVG with CSS transform on a `<g>` group** (exactly what densyatyping does)

### Performance comparison at ~1200 elements (777 paths + 417 circles + 30 route + 31 highlights)

| Factor | SVG | Canvas | Static image (PNG/WebP) |
|---|---|---|---|
| Initial render (1200 elements) | ~5-15ms | ~2-5ms | Instant (pre-rendered) |
| Pan/zoom via CSS transform | GPU-composited, ~0ms JS | Must redraw every frame | GPU-composited, ~0ms JS |
| Individual element interaction | Native (DOM events, CSS :hover) | Manual hit-testing | Impossible |
| CSS-driven animations (ripple, shake) | Native SMIL or CSS keyframes | Manual rAF loop | Impossible |
| Dynamic highlighting (current line) | Toggle class/fill on subset | Redraw subset | Pre-render all states |
| Bundle size (data only) | ~50-150KB raw, ~10-30KB brotli | ~10-30KB JSON | ~200-500KB PNG |
| SEO/accessibility | Screen-reader friendly | Invisible to AT | Invisible to AT |

### Why SVG wins for this use case

1. **The map is static once rendered.** The ~1200 elements never change position — only the viewport (CSS transform on a parent `<g>`) changes. The browser GPU-composites the already-rendered SVG layer. No per-frame JS needed for pan/zoom.

2. **CSS transitions on SVG groups are free.** Setting `transition: transform 0.3s` on the world `<g>` and updating `transform="translate(tx ty) scale(s)"` gives smooth GPU-accelerated animation with zero JS per frame. Canvas would need a rAF loop with easing math.

3. **Element-level CSS animations work natively.** The ripple effect on station completion (`r: 6px → 78px, opacity: 0.85 → 0`) is a pure CSS keyframe. The train shake (`translate ±2.5px`) is another. No JS animation loop needed.

4. **1200 elements is well within SVG's comfort zone.** SVG performance degrades around 5000-10000 elements due to DOM overhead. At 1200, the difference between SVG and Canvas is negligible for initial render, and SVG wins for subsequent frames because the browser caches the rendered layer.

5. **Dynamic highlighting is trivial.** Changing the stroke color on 31 path elements for the current line highlight is a CSS class toggle. Canvas requires a full redraw of those paths.

### When Canvas would win

- If you needed 10,000+ particles or animated elements
- If you needed per-pixel effects (blur, glow, color mixing)
- If the map itself animated (stations moving, lines morphing)
- If you needed WebGL shaders

### When static image would win

- If the map never needed to pan/zoom (but it does)
- If there were no dynamic highlighting (but there is)
- For the initial "hero" view before the game starts (could use a pre-rendered PNG as a placeholder while the SVG loads)

### SVG optimization techniques for 1000+ elements

From MDN and browser rendering documentation:

1. **`shape-rendering="optimizeSpeed"`** on path/circle elements — disables anti-aliasing, faster rendering. Trade-off: slightly jagged edges. For a background map at 2.5x zoom, this is invisible.

2. **`vector-effect="non-scaling-stroke"`** on paths — keeps stroke width constant regardless of the group's scale transform. Without this, strokes get thicker when zoomed in and thinner when zoomed out. This is critical for the densyatyping approach where the world group is scaled 2.5x.

3. **Group elements by layer** — put all line paths in one `<g>`, all station circles in another, all highlights in another. The browser can optimize layer compositing.

4. **Avoid SVG filters** (`feGaussianBlur`, `feDropShadow`) — these are extremely expensive on large SVGs. Use CSS `filter` on the container instead, or pre-rendered raster effects.

5. **Use `<use>` for repeated shapes** — if station dots are identical, define one `<circle>` in `<defs>` and `<use>` it 400 times. The browser only stores one path definition. However, modern browsers are efficient enough that 400 inline `<circle r="1">` elements render fine.

6. **Minimize SVG attribute count** — use CSS classes instead of inline attributes. `class="station"` with `.station { fill: var(--dot); r: 1; }` is more compact than `fill="..." r="1"` on each element. SVG2 supports styling `r`, `cx`, `cy` via CSS.

7. **Avoid `<text>` elements if possible** — text rendering is the most expensive SVG operation. Densyatyping has zero text elements in the SVG (station names are shown in the HTML UI overlay, not on the map).

8. **Set `will-change: transform` on the world group** — hints the browser to promote it to its own compositor layer. Remove it when not animating to free memory.

---

## 2. Auto-Generating Metro Map Layout from Station Data

### The problem

Your `shenzhen-metro.json` has station lists per line with adjacency (order implies adjacency) and transfer info (stations appearing on multiple lines). You need x,y coordinates for each station to render the SVG.

### Three approaches, ranked by suitability

### Approach A: Real geographic coordinates (RECOMMENDED for v1)

**What densyatyping does.** Their coordinates are in the 38000+ range — these are real lat/lng projected to a pixel coordinate system.

**How to do it:**
1. Fetch real GPS coordinates for each Shenzhen Metro station (from OpenStreetMap, Wikidata, or a GTFS feed)
2. Apply a simple linear projection: `x = (lng - minLng) * scale`, `y = (lat - minLat) * scale`
3. Adjust `scale` so the map fits nicely in your viewBox
4. Store the coordinates in the JSON alongside station names

**Pros:**
- Visually recognizable as Shenzhen (players can see the actual geography)
- No layout algorithm needed — coordinates are fixed data
- Transfer stations automatically overlap (same GPS coords)
- Works perfectly with the densyatyping rendering approach

**Cons:**
- Requires sourcing GPS data for ~300 unique stations
- Lines will cross at non-90-degree angles (not the clean Vignelli schematic look)
- May need manual tweaking for transfer station alignment

**Data sources for Shenzhen Metro GPS coordinates:**
- OpenStreetMap Overpass API: query for `railway=station` + `station=subway` in Shenzhen bbox
- Wikidata SPARQL: stations have `P625` (coordinate location) property
- GTFS feed: Shenzhen Metro may publish a GTFS file with stop coordinates
- Manual: extract from Baidu Maps / Google Maps (tedious but accurate)

### Approach B: Schematic/octilinear layout algorithm (for Vignelli-style)

**What it produces:** The classic metro map look — lines only go in 8 directions (0°, 45°, 90°, 135°, 180°, 225°, 270°, 315°), stations evenly spaced, no geographic accuracy.

**Available libraries:**

| Library | Algorithm | Fit for metro maps | Stars | Notes |
|---|---|---|---|---|
| d3-force | Force-directed (Verlet integrator) | Poor — produces organic blobs, not schematic | 2k (d3-force) | Good for initial positioning, then snap to octilinear |
| ELK.js | Layered (Sugiyama), stress, force, mrtree, radial | Medium — `stress` algorithm approximates metro layout | 2.7k | Web Worker support, good for directed graphs |
| dagre | Layered (Sugiyama-style) | Poor — designed for DAGs, not cyclic transit networks | 5.7k | Would force a top-to-bottom or left-to-right flow |
| WebCola | Constraint-based layout | Good — can enforce octilinear constraints | 1.5k | Built on d3, supports custom constraints |

**Best approach for schematic layout:**

1. **d3-force + post-processing**: Run d3-force with link forces (adjacency = link), collide force (stations don't overlap), and center force. Then snap each station to the nearest octilinear grid point relative to its neighbors. This gives a "good enough" schematic without implementing a full algorithm.

2. **Custom octilinear algorithm**: The academic approach (from Stott et al., 2011 "Automatic Metro Map Layout Using Multicriteria Optimization"):
   - Initialize with geographic coordinates
   - Define constraints: octilinear edges, uniform edge lengths, minimal bends, minimal line crossings
   - Use simulated annealing or gradient descent to optimize
   - This is what professional transit map generators do, but it's ~500 lines of code

3. **ELK.js `stress` algorithm**: The stress majorization algorithm tries to place nodes so their Euclidean distances match a target distance matrix. If you set target distances based on graph hop distance (adjacent stations = 1 unit), it produces a reasonable schematic. Not octilinear, but cleaner than raw force-directed.

**Code sketch for d3-force approach:**

```javascript
import { forceSimulation, forceLink, forceManyBody, forceCollide, forceCenter } from 'd3-force';

function generateLayout(stations, lines, transfers) {
  // Build nodes: unique station names
  const nodeMap = new Map();
  stations.forEach(s => {
    if (!nodeMap.has(s.name)) {
      nodeMap.set(s.name, { id: s.name, lines: [] });
    }
  });

  // Build links: adjacent stations on each line
  const links = [];
  lines.forEach(line => {
    for (let i = 0; i < line.stations.length - 1; i++) {
      links.push({
        source: line.stations[i].name,
        target: line.stations[i + 1].name,
        line: line.color,
      });
    }
  });

  const nodes = [...nodeMap.values()];

  const simulation = forceSimulation(nodes)
    .force('link', forceLink(links).id(d => d.id).distance(60).strength(0.8))
    .force('charge', forceManyBody().strength(-200))
    .force('collide', forceCollide(30))
    .force('center', forceCenter(720, 450))
    .stop();

  // Run simulation to completion (no animation needed — we just want final positions)
  for (let i = 0; i < 300; i++) simulation.tick();

  // Extract coordinates
  const coords = {};
  nodes.forEach(n => {
    coords[n.id] = { x: Math.round(n.x), y: Math.round(n.y) };
  });

  return coords;
}
```

### Approach C: Pre-computed and stored in JSON (SIMPLEST)

**Just hardcode the layout.** Generate it once (using approach A or B), store x,y in the JSON, and never compute it at runtime. This is what densyatyping does — the SVG paths are static data, not computed on the fly.

**Recommended workflow:**
1. Write a one-time script (`scripts/generate_metro_layout.py`) that:
   - Fetches GPS coordinates from OSM/Wikidata
   - Projects them to pixel space
   - (Optionally) runs d3-force refinement for aesthetic adjustment
   - Outputs coordinates into `shenzhen-metro.json`
2. The Next.js app just reads the JSON and renders SVG paths from the coordinates
3. No layout library needed at runtime — zero client-side computation

### Recommendation

**For v1: Use Approach A (real GPS coordinates) with Approach C (pre-computed, stored in JSON).**

This gives you a recognizable Shenzhen map with minimal code. You can always switch to a schematic layout later by re-running the generation script with the d3-force algorithm.

---

## 3. SVG Pan/Zoom Animation — Following the Player

### Densyatyping's approach (verified from your analysis)

```
<svg viewBox="0 0 1440 900" class="fixed inset-0 z-0">
  <g class="world" style="transform: translate(tx ty) scale(2.5); transition: all 0.3s">
    <!-- 777 line paths -->
    <!-- 417 station circles -->
    <!-- 31 highlight paths (current line) -->
    <!-- 30 route station circles -->
  </g>
  <g class="player" style="transform: translate(720 450); transition: all 0.3s">
    <!-- train icon: rect 22x12 + rect for windows + circle for headlight -->
  </g>
</svg>
```

**Key insight**: The player group stays at center (720, 450 — half of viewBox). The world group moves to center the player's current station under the train icon. This is the "camera follows player" pattern.

### How to compute the world transform

When the player is at station with coordinates `(sx, sy)`:

```javascript
// Target: station should appear at center of viewport (720, 450)
const targetX = 720;
const targetY = 450;
const scale = 2.5; // zoom level

// World transform: move so that (sx, sy) maps to (targetX, targetY), then scale
const tx = targetX - sx * scale;
const ty = targetY - sy * scale;

worldGroup.style.transform = `translate(${tx}px, ${ty}px) scale(${scale})`;
```

### Two animation strategies

#### Strategy 1: CSS transition (what densyatyping uses — RECOMMENDED)

```css
.world {
  transition: transform 0.3s ease-out;
}
```

**Pros:** Zero JS per frame, GPU-composited, smooth on all devices.
**Cons:** Fixed duration/easing — can feel mechanical. No velocity-based smoothing. Can't handle continuous input (drag to pan).

#### Strategy 2: requestAnimationFrame interpolation (for more control)

```javascript
function animateTo(targetTx, targetTy, targetScale, duration = 300) {
  const startTx = currentTx, startTy = currentTy, startScale = currentScale;
  const startTime = performance.now();

  function frame(now) {
    const t = Math.min(1, (now - startTime) / duration);
    const eased = easeOutCubic(t); // or any easing function
    currentTx = lerp(startTx, targetTx, eased);
    currentTy = lerp(startTy, targetTy, eased);
    currentScale = lerp(startScale, targetScale, eased);
    worldGroup.setAttribute('transform',
      `translate(${currentTx} ${currentTy}) scale(${currentScale})`);
    if (t < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}
```

**Pros:** Custom easing, can chain animations, velocity-aware.
**Cons:** JS on every frame, more code, potential jank if frame drops.

**Recommendation: Use CSS transition (Strategy 1) for station-to-station movement.** It's simpler, faster, and matches the densyatyping UX. Only switch to rAF if you need drag-to-pan or momentum scrolling.

### SVG viewBox animation vs group transform animation

| Approach | How it works | Performance | Recommendation |
|---|---|---|---|
| **viewBox animation** | Change `viewBox="x y w h"` on `<svg>` | Triggers full SVG re-layout every frame — expensive | **Do NOT use** |
| **Group transform** | Change `transform` on inner `<g>` | GPU-composited if `will-change: transform` — near-zero cost | **Use this** |

**Why viewBox is bad for animation:** Changing viewBox forces the browser to recompute the mapping between SVG user units and screen pixels for every element. With 1200 elements, this is 1200 coordinate recalculations per frame. Group transform only affects the compositing matrix — the rendered elements are cached and just moved/scaled by the GPU.

### Additional rendering tips

1. **`will-change: transform`** on the world group — promotes to compositor layer
2. **`transform-origin: 0 0`** — ensures predictable transform math (top-left origin)
3. **`pointer-events: none`** on the SVG — prevents the map from intercepting keyboard/click events meant for the typing input
4. **`backface-visibility: hidden`** on the world group — can improve compositing performance

---

## 4. Performance for Chinese Users Accessing Korean Server

### Network characteristics

- **Route**: China → Great Firewall → Korea (Seoul region)
- **Latency**: ~50-80ms RTT (better than US/EU, but GFW adds jitter)
- **Bandwidth**: Usually fine for static assets, but GFW can throttle
- **Key risk**: GFW packet inspection can slow HTTPS handshake on first connection

### CDN strategies

| Strategy | Cost | Latency to China | Setup complexity |
|---|---|---|---|
| Cloudflare (global) | Free-$20/mo | ~30-50ms (has China PoPs) | Low — change DNS |
| Alibaba Cloud CDN | ~$15/TB | ~10-20ms (domestic China) | Medium — need ICP filing |
| Tencent Cloud CDN | ~$12/TB | ~10-20ms (domestic China) | Medium — need ICP filing |
| Vercel Edge (if deployed on Vercel) | Included | ~40-60ms (Hong Kong edge) | Zero — automatic |
| Cloudflare China (partnership with JD Cloud) | Enterprise | ~10ms | High — needs ICP + enterprise plan |

**Recommendation for a hobby project:**
- Deploy on Vercel — automatic global edge CDN, Hong Kong PoP serves Chinese users at ~40ms
- If self-hosting on Korean server: put Cloudflare in front (free plan), enable "China Network" if available
- For best China performance: Alibaba/Tencent CDN with ICP filing (requires Chinese business license)

### SVG compression sizes (estimated for Shenzhen Metro)

| Format | Estimated size | Notes |
|---|---|---|
| Raw SVG (1200 elements, verbose attributes) | ~80-150KB | Inline attributes, full precision |
| SVG with CSS classes (compact) | ~40-60KB | Shared styles, short class names |
| SVG brotli compressed | ~8-15KB | 80-90% reduction |
| SVG gzip compressed | ~12-20KB | 75-85% reduction |
| JSON data (coordinates + names) | ~30-50KB | If rendering SVG client-side from JSON |
| JSON brotli compressed | ~5-10KB | 80%+ reduction for repetitive JSON |

**Brotli vs gzip:** Brotli typically gives 15-20% better compression for text/SVG/JSON. All modern browsers support it (since 2020). Enable it on your server (Nginx/Apache/Next.js).

### Next.js specific optimizations

1. **Server-side render the SVG** — render the SVG in a React Server Component so it arrives in the initial HTML. No client JS needed for the first paint of the map. The ~1200 elements are in the HTML response, compressed with brotli.

2. **`next/font` for Chinese fonts** — Chinese font files are huge (5-20MB for full CJK). Use `next/font/google` with `Noto Sans SC` and the `subsets` option, or use a font-display: swap strategy. Better yet, use system fonts (`font-family: -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif`) which are pre-installed on all Chinese user devices.

3. **Static generation** — make the play page a static page (`export const dynamic = 'force-static'`). The SVG map data is baked into the HTML at build time. No server computation at runtime.

4. **Image optimization for design references** — use `next/image` for any PNG/JPG screenshots in docs. Not relevant for the SVG map itself.

### Service worker caching

For a typing game where the same map is loaded every session, a service worker can cache the SVG data (or the entire HTML page) for instant repeat visits:

```javascript
// sw.js — minimal cache-first strategy for the play page
const CACHE_NAME = 'subway-typing-v1';
const ASSETS = ['/play', '/data/shenzhen-metro.json'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE_NAME).then(c => c.addAll(ASSETS)));
});

self.addEventListener('fetch', e => {
  e.respondWith(
    caches.match(e.request).then(r => r || fetch(e.request).then(res => {
      caches.open(CACHE_NAME).then(c => c.put(e.request, res.clone()));
      return res;
    }))
  );
});
```

**However:** If you're using Next.js with SSR/SSG and the SVG is inline in the HTML, the browser's native HTTP cache already handles this. A service worker adds complexity for marginal benefit. **Skip the service worker unless you also need offline support** (which a typing game might want — play without internet).

### Lazy loading strategies for large SVGs

For 1200 elements (~15KB brotli), lazy loading is **not needed**. The SVG will load in a single HTTP response, parsed in <50ms.

Lazy loading becomes relevant if:
- You add station labels (text elements) — render names only for visible stations
- You add multiple cities — load each city's SVG on demand
- You add high-detail zoom levels — swap in a detailed SVG when zoomed in

**Implementation for visible-only station labels (if needed later):**

```javascript
// Only render station name <text> elements within the current viewport
function getVisibleStations(viewBox, stations) {
  return stations.filter(s =>
    s.x >= viewBox.x && s.x <= viewBox.x + viewBox.width &&
    s.y >= viewBox.y && s.y <= viewBox.y + viewBox.height
  );
}
```

---

## 5. Densyatyping.com Implementation Analysis (Confirmed)

Your analysis is thorough and accurate. Here's a structured summary with implementation notes:

### SVG structure

```
<svg viewBox="0 0 1440 900" class="fixed inset-0 z-0 pointer-events-none">
  <g class="world" style="transform: translate(tx ty) scale(2.5); transition: all 0.3s">
    <!-- Layer 1: All metro line segments (777 paths) -->
    <g class="lines">
      <path d="M..." fill="none" stroke="#lineColor" stroke-width="2" />
      ... × 777
    </g>

    <!-- Layer 2: All station dots (417 circles) -->
    <g class="stations">
      <circle cx="..." cy="..." r="1" fill="var(--station-dot)" />
      ... × 417
    </g>

    <!-- Layer 3: Current route highlight (31 paths) -->
    <g class="highlight-line">
      <path d="M..." fill="none" stroke="#80C241" stroke-width="3.5" />
      ... × 31
    </g>

    <!-- Layer 4: Current route stations (30 circles) -->
    <g class="route-stations">
      <circle cx="..." cy="..." r="1.6" fill="#fff" />
      ... × 30
    </g>
  </g>

  <!-- Player group — stays at viewport center, NOT inside world group -->
  <g class="player" style="transform: translate(720px 450px); transition: all 0.3s">
    <rect x="-11" y="-6" width="22" height="12" rx="2" fill="..." />  <!-- train car -->
    <rect x="-8" y="-4" width="6" height="4" fill="..." />            <!-- windows -->
    <circle cx="9" cy="0" r="2" fill="..." />                         <!-- headlight -->
  </g>
</svg>
```

### Key architectural decisions

1. **Player group is OUTSIDE the world group** — the train icon stays at viewport center (720, 450). The world moves beneath it. This avoids the train scaling with the world zoom.

2. **`transition: all` on both groups** — any transform change animates smoothly in 0.3s. Simple, effective, no JS animation loop.

3. **Real geographic coordinates** (38000+ range) — not schematic/octilinear. The map looks like the actual city.

4. **CSS variables for theming** — `var(--station-dot)` allows dark/light mode switching without re-rendering the SVG.

5. **Ripple animation** — CSS keyframe on a circle element: `r: 6px → 78px, opacity: 0.85 → 0`. This is likely triggered by adding a class to a station circle when the player passes it.

6. **Train shake animation** — CSS keyframe: `translate ±2.5px`. Triggered on typing error. Duration ~0.3s.

### What to copy vs what to change

| Aspect | Copy from densyatyping | Change for our project |
|---|---|---|
| SVG architecture (world group + player group) | Yes | — |
| CSS transition for pan/zoom | Yes | — |
| Player outside world group | Yes | — |
| Real geographic coordinates | Yes (different city) | Shenzhen GPS coords |
| viewBox="0 0 1440 900" | Yes | — |
| Station dot r=1, route dot r=1.6 | Yes | — |
| Highlight stroke-width=3.5 | Yes | — |
| `transition: all 0.3s` | Yes | Consider `transition: transform 0.3s` (more specific, avoids animating unintended properties) |
| `pointer-events: none` on SVG | Yes | — |
| Ripple keyframe (r 6→78) | Yes | Adjust max radius for Shenzhen station spacing |
| Train shake keyframe | Yes | — |
| Train icon shape (rect 22x12) | Yes | Could customize for Shenzhen Metro train style |

---

## 6. Implementation Recommendations for Next.js

### Architecture

```
src/
  app/
    play/
      page.tsx          # Server Component — renders SVG inline in HTML
  components/
    MetroMap.tsx        # Server Component — generates SVG from data
    PlayerIcon.tsx      # Client Component — train icon (needs animation triggers)
    TypingGame.tsx      # Client Component — game logic, updates world transform
  data/
    shenzhen-metro.json # Includes pre-computed x,y coordinates
  lib/
    metro-data.ts       # Type definitions + data loading utilities
```

### Step-by-step plan

1. **Add GPS coordinates to `shenzhen-metro.json`**
   - Write a script (`scripts/fetch_station_coords.py`) that queries OSM/Wikidata for each station's GPS coordinates
   - Add `x, y` fields to each station object (projected to pixel space)
   - Also add `path` data for each line segment (the `d` attribute for each `<path>`)

2. **Create `MetroMap.tsx` (Server Component)**
   - Reads `shenzhen-metro.json` at build time
   - Renders the SVG with all line paths, station circles
   - No client JS — pure HTML output
   - ~1200 elements, ~15KB brotli compressed

3. **Create `PlayerIcon.tsx` (Client Component)**
   - Renders the train icon SVG group
   - Positioned at viewport center via CSS transform
   - Receives animation triggers (shake) via props

4. **Create `TypingGame.tsx` (Client Component)**
   - Manages game state: current station index, current line, score
   - Computes world transform: `translate(tx ty) scale(s)` to center the current station
   - Updates the world group's transform via `ref.current.style.transform`
   - CSS transition handles smooth animation

5. **Optimize the SVG**
   - Add `shape-rendering="optimizeSpeed"` on paths
   - Add `vector-effect="non-scaling-stroke"` on line paths
   - Use CSS classes instead of inline attributes where possible
   - Set `will-change: transform` on the world group (and remove when idle)

6. **Test performance**
   - Chrome DevTools Performance tab — check for layout/paint thrashing during pan/zoom
   - Lighthouse — verify no CLS from the SVG background
   - Test on mobile (Safari iOS) — SVG compositing can differ

### Code sketch: MetroMap.tsx

```tsx
import metroData from '@/data/shenzhen-metro.json';

export function MetroMap() {
  const { lines, stations } = metroData;

  return (
    <svg
      viewBox="0 0 1440 900"
      className="fixed inset-0 z-0 pointer-events-none"
      aria-hidden="true"
    >
      <g
        ref={worldRef}
        className="world"
        style={{
          transform: 'translate(720px 450px) scale(2.5)',
          transition: 'transform 0.3s ease-out',
          willChange: 'transform',
        }}
      >
        {/* Line segments */}
        <g className="lines">
          {lines.map(line =>
            line.segments.map((seg, i) => (
              <path
                key={`${line.id}-${i}`}
                d={seg.d}
                fill="none"
                stroke={line.color}
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
                shapeRendering="optimizeSpeed"
              />
            ))
          )}
        </g>

        {/* Station dots */}
        <g className="stations">
          {stations.map(s => (
            <circle
              key={s.name}
              cx={s.x}
              cy={s.y}
              r={1}
              fill="var(--station-dot)"
              shapeRendering="optimizeSpeed"
            />
          ))}
        </g>
      </g>
    </svg>
  );
}
```

### Code sketch: world transform calculation

```typescript
function computeWorldTransform(
  stationX: number,
  stationY: number,
  viewBoxW = 1440,
  viewBoxH = 900,
  scale = 2.5
): string {
  const tx = viewBoxW / 2 - stationX * scale;
  const ty = viewBoxH / 2 - stationY * scale;
  return `translate(${tx}px, ${ty}px) scale(${scale})`;
}

// When player advances to next station:
worldRef.current.style.transform = computeWorldTransform(
  nextStation.x,
  nextStation.y
);
// CSS transition handles the animation automatically
```

---

## 7. Summary Decision Matrix

| Decision | Recommendation | Confidence |
|---|---|---|
| Rendering technology | SVG with CSS transform on `<g>` | High — proven by densyatyping, 1200 elements is SVG sweet spot |
| Layout generation | Pre-computed GPS coordinates stored in JSON | High — simplest, most recognizable, zero runtime cost |
| Pan/zoom animation | CSS `transition: transform 0.3s` on world group | High — GPU-composited, zero JS per frame |
| Viewport approach | Group transform (NOT viewBox animation) | High — viewBox animation triggers full re-layout |
| Player positioning | Outside world group, fixed at viewport center | High — avoids scaling the player icon |
| Stroke width during zoom | `vector-effect="non-scaling-stroke"` | High — keeps lines crisp at any zoom level |
| CDN | Vercel Edge (if Vercel) or Cloudflare (if self-hosted) | Medium — depends on deployment choice |
| Font loading | System fonts (PingFang SC, Microsoft YaHei) | High — zero download, instant render on Chinese devices |
| Service worker | Skip for v1, add if offline play is needed | Medium |
| SVG optimization | `shape-rendering="optimizeSpeed"`, CSS classes, no filters | High |
| Data flow | SSG with SVG inline in HTML, client JS only for game logic | High |
