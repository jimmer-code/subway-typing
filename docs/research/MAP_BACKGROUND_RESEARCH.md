# 地铁地图背景 & 动画效果 — 研究报告与实现方案

> 历史研究文档：其中的实现计划和部署建议可能已经过期。当前功能、架构和生产发布以[项目维护指南](../MAINTAINER_GUIDE.md)为准。

## 一、原站 densyatyping.com 的实现方式（已通过 CDP 深度分析确认）

### 核心架构
原站使用**全屏 SVG**（非 Canvas）作为地图背景：

```
<svg viewBox="0 0 1440 900" class="fixed inset-0 z-0 pointer-events-none">
  <g class="world" transform="translate(tx ty) scale(2.5)" style="transition: all">
    <!-- 777条线路路径 (path, fill=none, stroke=线路色) -->
    <!-- 417个站点圆点 (circle, r=1, fill=var(--station-dot)) -->
    <!-- 31条高亮路径 (当前线路, stroke=#80C241, stroke-width=3.5) -->
    <!-- 30个当前线路站点 (circle, r=1.6, fill=#fff) -->
  </g>
  <g class="player" transform="translate(720 450)" style="transition: all">
    <!-- 列车图标: rect 22×12 (车体) + rect (窗户) + circle (车灯) -->
  </g>
</svg>
```

### 关键设计决策
1. **玩家组在 world 组之外** — 列车图标固定在视口中心 (720, 450)，world 组移动到当前站点下方
2. **CSS transition 驱动平移** — `transition: all 0.3s` 在 world 和 player 组上，零 JS 每帧开销
3. **真实地理坐标** — 坐标在 38000+ 范围，是真实经纬度投影到像素空间
4. **CSS 变量主题切换** — `var(--station-dot)`, `var(--map-bg)` 等，日/夜主题无需重渲染 SVG
5. **纯 CSS 动画** — 涟漪效果（r: 6px→78px）、列车抖动（translate ±2.5px）都是 CSS keyframes

### 动画效果清单
| 效果 | 实现方式 | 触发时机 |
|------|----------|----------|
| 地图平移到下一站 | CSS transition 在 world 组的 transform | 完成当前站点打字 |
| 列车方向旋转 | CSS transition 在 player-body 的 transform | 线路方向变化 |
| 涟漪扩散 | CSS keyframe: r 6→78px, opacity 0.85→0, 0.6s | 到达新站点 |
| 列车抖动 | CSS keyframe: translate ±2.5px, 0.32s | 打字错误 |
| 车体变色 | CSS transition: fill 80ms, miss时变红色 | 打字错误 |
| 车灯光晕 | player-halo circle, opacity 0.16, r=12 | 常驻 |

---

## 二、技术选型决策

### SVG vs Canvas vs 静态图片

| 方案 | 元素数~1200时性能 | 动画支持 | 主题切换 | 包大小 | 结论 |
|------|-------------------|----------|----------|--------|------|
| **SVG + CSS transform** | GPU合成,0ms/帧 | 原生CSS动画 | CSS变量,零开销 | ~15KB brotli | **推荐** |
| Canvas 2D | 需rAF重绘 | 手写动画 | 手动重绘 | ~10KB JSON | 过度复杂 |
| 静态PNG | 即时渲染 | 不可能 | 不可能 | ~300KB | 无法平移 |

**结论：完全复刻原站方案 — SVG + CSS transform on `<g>` group**

### 坐标生成方案

| 方案 | 效果 | 复杂度 | 推荐 |
|------|------|--------|------|
| **A. 真实GPS坐标** | 地理准确,玩家认得出来 | 低(一次性抓取) | **v1 推荐** |
| B. d3-force力导向 | 示意图风格,整洁 | 中(需调参) | 后续可选 |
| C. 八方向示意图 | Vignelli经典风格 | 高(~500行代码) | 远期目标 |

**结论：v1 用真实GPS坐标，从OpenStreetMap/Wikidata抓取，存入JSON**

---

## 三、深圳地铁GPS坐标获取方案

### 方案1：OpenStreetMap Overpass API（推荐）

```python
# scripts/fetch_station_coords.py
import requests, json

# 查询深圳所有地铁站
query = """
[out:json][timeout:60];
(
  area["name"="深圳市"]->.a;
  node["railway"="station"]["station"="subway"](area.a);
  node["railway"="subway_entrance"](area.a);
);
out body;
"""
resp = requests.post("https://overpass-api.de/api/interpreter", data={"data": query})
stations = resp.json()["elements"]
# 结果包含 lat/lon，投影到像素坐标后写入 JSON
```

### 方案2：Wikidata SPARQL

```sparql
SELECT ?station ?stationLabel ?coords WHERE {
  ?station wdt:P31 wd:Q2175765 .  # 地铁站
  ?station wdt:P131 wd:Q15174 .   # 位于深圳市
  ?station wdt:P625 ?coords .     # 坐标
  SERVICE wikibase:label { bd:serviceParam wikibase:language "zh". }
}
```

### 方案3：从已有数据推断（最简单但不够准确）
用线路顺序生成简化坐标 — 每条线按顺序排列，换乘站对齐。不需要外部数据源。

### 坐标投影公式

```python
# 经纬度 → 像素坐标
def project(lat, lng, all_lats, all_lngs, target_w=14400, target_h=9000):
    min_lat, max_lat = min(all_lats), max(all_lats)
    min_lng, max_lng = min(all_lngs), max(all_lngs)
    x = (lng - min_lng) / (max_lng - min_lng) * target_w
    y = (max_lat - lat) / (max_lat - min_lat) * target_h  # y轴翻转
    return x, y
```

---

## 四、实现计划

### Phase 1: 获取坐标数据（1小时）
- [ ] 写脚本从 OSM Overpass API 抓取深圳地铁站 GPS 坐标
- [ ] 投影到像素空间，匹配到现有 `shenzhen-metro.json` 的站点名
- [ ] 为每条线路的每段（station[i]→station[i+1]）生成 SVG path 的 `d` 属性
- [ ] 输出增强版 `shenzhen-metro-coords.json`

### Phase 2: MetroMap 组件（2小时）
- [ ] 创建 `src/components/MetroMap.tsx` — Server Component
  - 读取坐标 JSON
  - 渲染 SVG: `<svg viewBox="0 0 1440 900" class="fixed inset-0 z-0 pointer-events-none">`
  - world 组: 所有线路path + 所有站点circle
  - 高亮组: 当前线路path (stroke=lineColor, stroke-width=3.5)
  - 当前线路站点circle (r=1.6, fill=#fff)
  - 玩家组: 列车图标 (rect车体 + rect窗户 + circle车灯 + circle光晕)
- [ ] SVG优化: `shape-rendering="optimizeSpeed"`, `vector-effect="non-scaling-stroke"`, CSS类替代内联属性

### Phase 3: 动画集成（1小时）
- [ ] 在 `TypingGame.tsx` 中:
  - 计算 world transform: `translate(tx ty) scale(2.5)` 使当前站点居中
  - 站点切换时更新 transform，CSS transition 自动动画
  - 列车方向: 根据 prev/next 站点坐标计算旋转角度
- [ ] 添加涟漪动画: 站点完成时在当前位置插入 `<circle class="ripple">`
- [ ] 添加列车抖动: 打字错误时给 player 组添加 `.miss` class
- [ ] 添加车灯变色: miss 时 `--train-car` 变红

### Phase 4: 性能优化（30分钟）
- [ ] `will-change: transform` 在 world 组上
- [ ] `transform-origin: 0 0` 确保 transform 数学正确
- [ ] 确认 brotli 压缩开启（Next.js 默认开启）
- [ ] Chrome DevTools Performance 检查无 layout/paint 抖动

---

## 五、韩国服务器部署 & 中国用户体验优化

### 网络延迟分析
- 中国 → 韩国（首尔）: ~50-80ms RTT
- GFW 增加抖动，特别是 HTTPS 握手阶段
- 静态资源传输通常没问题，首字节延迟是瓶颈

### 推荐部署架构

```
中国用户 → Cloudflare CDN (免费版, 香港/日本PoP ~30ms)
          ↓ 回源
          韩国 ops-hub 服务器 (Next.js standalone)
```

### 具体措施

| 措施 | 效果 | 难度 |
|------|------|------|
| **Cloudflare 前置代理** | 缓存静态资源, TLS 终止在边缘, 减少 RTT | 低(改DNS) |
| **Next.js SSG** | 地图SVG内联在HTML, 零运行时计算 | 已有 |
| **系统字体** | PingFang SC / Microsoft YaHei, 零下载 | 已有 |
| **Brotli 压缩** | SVG ~15KB, JSON ~8KB | Next.js默认 |
| **HTTP/2** | 多路复用, 减少连接数 | Nginx配置 |
| **SVG内联在HTML** | 零额外请求, 随首屏到达 | SSG实现 |

### 首屏加载预算
| 资源 | 大小 | 说明 |
|------|------|------|
| HTML (含内联SVG) | ~30-40KB brotli | 包含1200个SVG元素 |
| CSS | ~8KB brotli | Tailwind + 自定义 |
| JS (客户端) | ~50-80KB brotli | React + 游戏逻辑 |
| 字体 | 0KB | 使用系统字体 |
| **总计** | **~90-130KB** | **单次请求 < 200KB** |

中国用户经 Cloudflare 香港节点: 首屏 ~400-600ms (含 TLS 握手)

### 不需要做的事情
- ❌ Service Worker — SSG + HTTP 缓存已足够
- ❌ 图片懒加载 — SVG 内联在 HTML 中
- ❌ Web Worker — 坐标是静态数据, 无运行时计算
- ❌ CDN 分片 — 130KB 一次请求搞定

---

## 六、关键 CSS 动画定义

```css
/* 涟漪扩散 — 到达新站点 */
@keyframes ripple-spread {
  0% { r: 6px; opacity: 0.85; }
  100% { r: 78px; opacity: 0; }
}
.ripple { animation: 0.6s ease-out 0s 1 normal forwards running ripple-spread; }
.ripple-late { animation-delay: 0.12s; }

/* 列车抖动 — 打字错误 */
@keyframes train-shake {
  0%, 100% { transform: translate(0); }
  20% { transform: translate(-2.5px, 1.5px); }
  40% { transform: translate(2.5px, -1.5px); }
  60% { transform: translate(-2px, -1px); }
  80% { transform: translate(2px, 1px); }
}
.player.miss .player-shake { animation: 0.32s ease-in-out train-shake; }

/* 车体变色 — 打字错误 */
.train-car { fill: var(--train-car); transition: fill 80ms ease-out; }
.player.miss .train-car { fill: #ef4444; }
.player.miss .player-halo { fill: #ef4444; opacity: 0.34; }

/* 地图平移 — 站点切换 */
.world { transition: transform 0.3s ease-out; will-change: transform; transform-origin: 0 0; }
.player { transition: transform 0.3s ease-out; transform-origin: 0 0; }
```

---

## 七、World Transform 计算

```typescript
// 当前站点的像素坐标 (来自 JSON)
const stationX = currentStation.x;
const stationY = currentStation.y;

// 目标: 站点应该出现在视口中心
const VIEWPORT_W = 1440;
const VIEWPORT_H = 900;
const SCALE = 2.5;

// World transform: 移动使 (stationX, stationY) 映射到 (720, 450)
const tx = VIEWPORT_W / 2 - stationX * SCALE;
const ty = VIEWPORT_H / 2 - stationY * SCALE;

worldRef.current.style.transform = `translate(${tx}px, ${ty}px) scale(${SCALE})`;
// CSS transition 自动处理 0.3s 平滑动画
```

---

## 八、列车方向旋转

```typescript
// 根据当前站点和下一站点计算方向
const dx = nextStation.x - currentStation.x;
const dy = nextStation.y - currentStation.y;
const angle = Math.atan2(dy, dx);

// player-body 的 transform
playerBodyRef.current.style.transform = `rotate(${angle}rad)`;
// CSS transition 自动平滑旋转
```
