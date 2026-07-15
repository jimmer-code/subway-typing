# 运行时地图真实感与沉浸感深度调研

> 调研日期：2026-07-15
> 适用范围：游戏运行时地图，不包含首页线网总览
> 结论状态：可用于下一阶段技术方案与成都原型实施
> 置信度标记：`高` = 代码/样本/官方规范直接支持；`中` = 多项证据支持但仍需原型或合规确认；`低` = 待用户研究验证

## 一句话结论

**推荐继续使用现有 SVG 相机，离线生成“正北朝上的真实轨道曲线 + 克制的城市地理锚点”，而不是在游戏页引入完整 MapLibre/在线底图。** 现有坐标已经是正北朝上的地理投影，当前不真实的主因是前端把相邻站点直接连成直线，并且没有河流、主干走廊、地标和附近站名提供空间参照。`高`

这条路线能保留当前静态导出、Caddy 托管和固定列车/移动世界的交互模型；真实轨道数据的体量也足够小。成都实时 OSM 样本包含 45 条方向或变体关系、280 个唯一轨道 way、约 10,100 个几何点，原始 Overpass JSON 为 1,189,045 bytes，gzip 后为 167,907 bytes。`高`

不建议直接叠一张完整道路地图。游戏的核心任务是打字，底图应提供“我在城市哪里、线路正往哪个方向走”的感觉，而不是承担步行导航。大量道路、铁路和水系的成都粗筛样本已有 7,265 个对象、74,932 个点，紧凑 JSON gzip 后仍约 399 KB；不筛选会增加解析、绘制和视觉噪声。`高`

## 1. 现状审计

### 1.1 坐标与朝向

- [`data/generate_city_metro.py`](../../data/generate_city_metro.py) 的投影是 `x = 经度差 × cos(中纬度)`、`y = 最大纬度 - 当前纬度`，所以经度向东增大、纬度向北时 y 变小，已经是正北朝上。`高`
- [`data/build_cities_from_osm_nodes.py`](../../data/build_cities_from_osm_nodes.py) 使用同样的 y 轴翻转逻辑；当前多城市数据不是人为旋转的示意图。`高`
- [`src/components/MetroMap.tsx`](../../src/components/MetroMap.tsx) 只平移和缩放 `<g>` 世界层，没有旋转地图；只有列车根据当前站到下一站的方向旋转。`高`
- 因此下一阶段不需要“纠正地图朝向”，只需要继续保证相机 bearing 恒为 0，并在角落保留固定北针来建立用户预期。`高`

### 1.2 为什么实际观感仍像抽象折线

- 生成器当前 Overpass 查询只输出 route relation 和 relation 的 node 成员，没有请求 `way(r.routes)`；`parse_elements()` 虽然能接收 way，但实际查询结果里没有真实轨道 way。`高`
- `MetroMap` 对每对相邻站直接生成 `M x1 y1 L x2 y2`，因此弯道、隧道曲线、线路并行段和进站走向全部丢失。`高`
- `MetroLine.segments` 已存在于类型中，深圳 JSON 也带有该字段，但运行时组件没有读取它。这个字段可升级为“每个站间一条真实 SVG path”，并保留直线降级路径。`高`
- 当前地图没有附近站名、河流、环路或城市地标；用户只能看到一组点线，缺少识别城市空间所需的稳定锚点。`高`

### 1.3 当前数据和包体基线

本地 11 城 JSON 合计 713,869 bytes，gzip 约 109,502 bytes，Brotli 约 82,929 bytes，共 150 条线路、2,981 个唯一站点。成都单城当前 JSON 为 84,576 bytes，gzip 12,741 bytes，Brotli 9,461 bytes。`高`

这说明“按城市单独加载静态场景数据”与现有规模匹配；不应为了少量几何内容先引入完整地图引擎。`高`

## 2. 成都线上 OSM 样本

### 2.1 真实轨道样本

只读查询范围沿用项目的成都 bbox：`30.35, 103.7, 30.95, 104.45`。查询 `route=subway|light_rail` relation、relation 的 way 几何和 stop node，结果如下。`高`

| 指标 | 实测值 | 置信度 |
| --- | ---: | --- |
| route relations | 45 | 高 |
| unique route ways | 280 | 高 |
| returned nodes | 884 | 高 |
| way geometry points | 10,100 | 高 |
| Overpass JSON raw | 1,189,045 B | 高 |
| Overpass JSON gzip -9 | 167,907 B | 高 |
| relations without way members | 0 | 高 |

OSM 公共交通 route relation 本来就可以同时保存 stop/platform 与实际经过的 way；Overpass 的 recurse/down 或 `way(r.routes)` 可以取得 relation 内的 way 和节点几何。[OSM route relation](https://wiki.openstreetmap.org/wiki/Route_relation)、[OSM 公共交通模型](https://wiki.openstreetmap.org/wiki/Public_transit)、[Overpass QL](https://wiki.openstreetmap.org/wiki/OverpassQL)。`高`

### 2.2 背景要素粗筛样本

同一 bbox 粗筛 `river|canal`、`motorway|trunk` 与地面铁路，得到 7,265 个对象和 74,932 个点；紧凑化后仍为 1,615,111 bytes raw、399,450 bytes gzip。`高`

| 层 | 对象数 | 几何点数 | 结论 |
| --- | ---: | ---: | --- |
| river | 227 | 13,122 | 需要合并、按名称/长度筛选 `高` |
| canal | 847 | 10,904 | 只保留能形成城市识别的主水系 `高` |
| motorway | 1,712 | 12,067 | OSM way 被切得很碎，不能逐 way 渲染 `高` |
| trunk | 1,824 | 16,645 | 只应保留少数环路/放射走廊 `高` |
| surface rail | 2,655 | 22,194 | 只保留主铁路走廊和主要客站 `高` |

结论是：轨道几何可以近乎完整保留；背景层必须在构建期做过滤、拼接、简化和量化，不能把 Overpass 输出原样发给浏览器。MapLibre 的官方大数据指南也建议删除无用属性、降低坐标精度、简化几何，并在数据继续增大时改用矢量瓦片。[MapLibre 大型 GeoJSON 指南](https://maplibre.org/maplibre-gl-js/docs/guides/large-data/)。`高`

## 3. 四条实现路线对比

| 路线 | 真实感 | 首次加载与运行时 | 静态导出适配 | 维护成本 | 结论 |
| --- | --- | --- | --- | --- | --- |
| A. 现有 SVG + 每城离线场景 JSON | 高；可画真实轨道、河流、少量道路和标签 `高` | JS 增量很小；数据按城加载 `高` | 完全适配 `高` | 中 `中` | **推荐** |
| B. MapLibre + 每城 GeoJSON | 很高；标签碰撞与样式能力成熟 `高` | 仅 MapLibre 5.24.0 生产 JS 实测约 1.06 MB raw / 275 KB gzip / 225 KB Brotli `高` | 可适配，但引入 WebGL、worker 和更多资源 `高` | 中高 `高` | 暂不采用 |
| C. MapLibre + PMTiles | 最高；可承载完整矢量底图 `高` | 仍有 MapLibre 成本，另需瓦片构建和样式资产 `高` | Caddy 可返回 206，PMTiles 可用 Range Request 按需读取 `高` | 高 `高` | 只作为未来探索地图方案 |
| D. 在线 OSM raster/vector tiles | 高 `高` | 运行时依赖第三方网络、缓存与服务策略 `高` | 破坏当前离线静态数据闭环 `高` | 中高 `高` | 不采用 |

PMTiles 是单文件瓦片金字塔，读取器通过 HTTP Range Requests 只获取所需瓦片；Caddy `file_server` 默认可对部分内容返回 206，因此生产栈技术上支持该路线。[PMTiles 概念](https://docs.protomaps.com/pmtiles/)、[Caddy file_server](https://caddyserver.com/docs/caddyfile/directives/file_server)。`高`

如果未来确实进入完整矢量底图阶段，Tippecanoe 可以把 GeoJSON 构建为多级矢量瓦片，并提供按密度丢弃、线面简化和最大瓦片尺寸控制；它适合作为离线构建工具，不需要进入浏览器运行包。[Tippecanoe](https://github.com/felt/tippecanoe)。`高`

但是 PMTiles/MapLibre 解决的是“可自由浏览的完整地图”，当前游戏只需要跟随一小段线路。为尚未出现的需求付出地图引擎、瓦片、字体、样式和 WebGL 生命周期成本，不划算。`中`

也不应从 `tile.openstreetmap.org` 批量预取城市瓦片做离线包；OSMF 的 tile policy 明确禁止 bulk download/offline prefetch，且公共 tile 服务不提供 SLA。[OSM Tile Usage Policy](https://operations.osmfoundation.org/policies/tiles/)。`高`

## 4. 推荐架构：North-up Local Map Scene

### 4.1 数据结构

建议把现有 CityData 扩展为可选 `mapScene`，继续让旧 JSON 可用。`高`

```ts
interface CityMapScene {
  source: {
    provider: "OpenStreetMap";
    fetchedAt: string;
    licenceUrl: string;
  };
  projection: {
    type: "equirectangular";
    bbox: [south: number, west: number, north: number, east: number];
    mapWidth: number;
    mapHeight: number;
    midLatitude: number;
    padding: number;
  };
  context: {
    water: string[];
    majorRoads: string[];
    surfaceRail: string[];
    landmarks: Array<{ id: string; name: string; x: number; y: number; kind: string }>;
  };
}

interface MetroLine {
  // 第 i 条 path 对应 stations[i] -> stations[i + 1]
  segments?: string[];
}
```

经纬度交换格式必须明确：GeoJSON/RFC 7946 的 position 前两项是 longitude、latitude，并使用 WGS 84。生成器内部可保留 `[lon, lat]`，输出前统一投影，避免 lat/lon 颠倒。[RFC 7946](https://www.rfc-editor.org/info/rfc7946/)。`高`

投影参数必须和站点、轨道、背景共用并写入元数据。当前仅根据站点范围临时 fit 的逻辑若被多个生成器分别执行，会造成底图与站点漂移。`高`

### 4.2 真实站间轨道生成流程

1. 查询 route relations，并明确请求 relation 的 way geometry；Overpass 只用于构建期，不在用户浏览器运行。`高`
2. 按项目已有的 line canonicalization 分组，但保留每个方向和支线 relation，不再只用 `merge_directions()` 取最长站序列。`高`
3. 按 relation member 顺序读取 way，依据共享端点翻转并拼接；断点写入 QA 报告。OSM route member 理论上按线路顺序组织，但环线、分叉和回折存在顺序损坏风险，必须验证而不能盲信。[OSM route member order](https://wiki.openstreetmap.org/wiki/Route_relation)。`高`
4. 把每个 stop 投影到拼接轨道的最近位置，按累计里程切出相邻站间 path。`中`
5. 对 path 做轻量 Ramer–Douglas–Peucker 简化和坐标量化；保留站点附近与急弯处精度。RFC 7946 也明确提示坐标精度会显著影响 JSON 体积。`高`
6. 生成 `segments[i]`；若某一段断开、反向或离站过远，则只对该段回退到直线，并在构建时失败或告警。`高`
7. 生成每城可视化 QA 页面：真实轨道、站点、站序方向、断点和回退段一眼可查。`中`

已有研究已经展示可从 OSM 大规模生成地理或示意公共交通图，并强调拓扑、线路走向与简化约束需要作为生成管线的一部分，而不是只靠前端连点。[Large-scale Generation of Transit Maps from OpenStreetMap Data](https://doi.org/10.1080/00087041.2024.2325761)。`高`

### 4.3 背景层只保留“城市锚点”

推荐从后到前的图层：`water → major road corridors → surface railway → inactive metro → active route → stations → labels → train`。`中`

- 水系：成都优先保留锦江等能帮助识别方向的主水系，不渲染所有渠和支流。`中`
- 道路：只保留少数环路和强识别性的放射走廊；先把同名/同 ref 的碎 way 合并成一个或少数 path。`中`
- 地面铁路：只保留经过主要客站的走廊，不展示编组场和密集支线。`中`
- 地标：每城人工维护 8–20 个稳定地标，优先机场、主要火车站、城市中心、大型水体；OSM 自动候选只作为辅助。`中`
- 行政边界：游戏页不建议展示。它对打字旅程帮助小，也会提高国内公开地图内容审核的复杂度。`高`
- 建筑物、普通街道、商铺 POI、实时交通：不展示。它们既抢注意力，也会把产品推向完整地图服务。`高`

渲染时把同一视觉层的碎 geometry 合并为少数带多 subpath 的 SVG `<path>`，而不是为每个 OSM way 建一个 React 节点；只有需要按站进度变色的 active segments 保持独立。`高`

### 4.4 标签与相机

- 地图始终正北朝上，北针固定在屏幕角落；列车可以沿切线旋转。北向上不一定在所有导航任务里更快，但一项计算机导航实验中，track-up 组报告更高任务难度、认为地图帮助更小；本产品又不需要驾驶式转向，因此固定 north-up 是合理选择。[North-up vs track-up study](https://doi.org/10.1177/154193120104502322)。`中`
- 同时显示的动态标签控制在 6–12 个：当前站、下一站、上一个站、附近换乘站和少量地标。数量需通过原型验证。`中`
- 标签应在 screen-space 图层中保持稳定字号，而不是随 world group 缩放；只对少量可见标签每帧更新屏幕坐标。`高`
- 相机仍跟随列车，但 zoom 应在到站时才切换目标，并加入滞回，避免线路长短差异导致持续“呼吸式缩放”。`中`
- 视野至少覆盖当前站与下一站，并尽量包含一个附近锚点；没有锚点时宁可留白，不自动扩大到整座城市。`中`
- `prefers-reduced-motion` 下继续直接定位或使用极短过渡；到站 ripple 保持一次性，不恢复永动圆圈。`高`

## 5. 合规与许可边界

### 5.1 OpenStreetMap

公开使用 OSM Produced Work 需要清晰归因；互动地图通常在地图角落显示 attribution，也可以在启动页展示后折叠，但折叠后仍要能找到许可信息。[OSMF Attribution Guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines)。`高`

当前 `src/` 中没有查到面向用户的 OpenStreetMap/ODbL attribution，维护指南只说明了生成器的数据来源；这是实现真实地理场景前应一起补上的现有缺口。`高`

推荐在游戏地图右下角展示可点击的 `© OpenStreetMap contributors`，链接到 `https://www.openstreetmap.org/copyright`；构建产物元数据同时保存抓取时间、查询范围和 ODbL 链接。`高`

Overpass 适合构建期按条件下载公共交通网络和小范围要素，不应成为运行时依赖；OSM 下载指南也建议大批量任务使用区域 extract，而不是主编辑 API。[OSM Downloading Data](https://wiki.openstreetmap.org/wiki/Downloading_data)。`高`

### 5.2 中国公开地图

《地图审核管理规定》第六条列明“景区地图、街区地图、公共交通线路图等内容简单的地图”不需要审核；上海规划资源部门的公开解释进一步限定为主要表现地铁/公交线路、内容简单且不涉及重要界线等需审核内容。[地图审核管理规定](https://www.beijing.gov.cn/zhengce/zhengcefagui/qtwj/201712/t20171206_1162174.html)、[上海市规划和自然资源局解释](https://ghzyj.sh.gov.cn/hyxw/20210903/9093fbde4603462db0cedb3d4772b810.html)。`高`

因此，**真实轨道 + 极少量城市锚点**有机会继续落在“内容简单的公共交通线路图”范围，但加入完整道路、水系、行政边界或自由浏览后是否仍适用不能仅凭技术团队判断；正式发布丰富底图前应向所在地自然资源主管部门或专业法务确认。本文不构成法律意见。`中`

最稳妥的产品边界是：不画行政区界、不画全国/省级轮廓、不提供定位/导航/用户 POI 标注，只把地理信息作为公共交通游戏的静态背景。`中`

## 6. 分阶段实施建议

### Phase 0：成都技术原型（0.5–1.5 天）

- 只改成都，抓取真实 route ways，生成每站间 `segments`。`中`
- `MetroMap` 优先使用 `line.segments[i]`，缺失时继续用直线。`高`
- 暂不加道路，只加一条主水系、主要火车站/机场和 6–12 个动态标签。`中`
- 产出白天/夜间、横屏/竖屏和 reduced-motion 截图。`高`

### Phase 1：稳健生成器与 QA（2–4 天）

- 固化 projection metadata、way 拼接、stop 投影、站间切片和简化。`中`
- 生成断点、离轨距离、反向、segment 数量不匹配的机器可读报告。`中`
- 为构建器增加确定性 fixture 测试；禁止线上 OSM 波动直接让 CI 失败。`高`

### Phase 2：轻量城市场景（2–3 天）

- 加入构建期背景筛选、路径合并、量化和分层样式。`中`
- 手工维护每城地标白名单；加入 OSM attribution。`高`
- 每城场景单独静态加载，不把 11 城一起打进首屏 JS。`高`

### Phase 3：全城市 QA 与上线（2–4 天）

- 逐城检查支线、环线、共线运营、远郊站和错误别名。`中`
- 在 320×568、390×844、900×964、1440×900 等视口检查当前/下一站可见性。`中`
- 上线前完成国内地图合规边界确认。`高`

单人完整落地预计约 1–2 周；最大不确定性来自各城市 OSM relation 的完整度和支线建模，而不是 SVG 渲染。`中`

## 7. 验收标准

### 数据正确性

- 地图始终正北朝上，world transform 不含 rotate。`高`
- 每条线路 `segments.length === stations.length - 1`；不满足时构建失败或明确记录回退段。`高`
- 成都原型至少 95% 可玩站间段使用真实轨道 path；阈值是产品目标，需实测。`中`
- 站点到对应轨道的距离超过阈值时生成报告，不静默吸附。`高`

### 视觉与体验

- 当前站、下一站、列车和 active route 在所有目标视口均有清楚层级。`中`
- 地图没有持续脉冲/往返的小圆圈；到站动效只触发一次。`高`
- 用户能在 3–5 秒内通过河流/环路/地标识别“正在城市哪一侧”，这是原型用户测试目标。`低`
- 背景层不会降低站名和输入卡片的对比度。`中`

### 性能与体积

- 游戏运行时不请求 Overpass、OSM tiles 或第三方地图 API。`高`
- 成都 `mapScene` 目标控制在 200 KB Brotli 内；这是基于轨道样本的工程预算，不是已达成值。`中`
- 桌面目标 p95 frame ≤ 16.7 ms，低端移动设备目标 p95 frame ≤ 33 ms；需要在原型上用 Performance trace 验证。`中`
- 单个语义背景层尽量合并成一个或少数 SVG path，避免数千 DOM 节点。`高`

## 8. 不建议做的事

- 不要把地图旋转成列车前进方向；这会破坏用户要求的 north-up，并让城市锚点不断移动。`高`
- 不要把 Overpass 查询放进浏览器；公共实例会超时或限流，数据也不应随一次游戏波动。`高`
- 不要把完整 OSM 标准瓦片下载进仓库；这违反公共 tile 服务的 offline/bulk policy。`高`
- 不要用“随机小图标/粒子/移动光点”制造沉浸感；真实线路、空间锚点和稳定相机比装饰动画更有效，但仍需用户测试验证主观提升。`中`
- 不要一次改完 11 城再看效果；成都包含环路、支线、远郊和较密网络，适合作为第一座验证城市。`中`

## 9. 推荐的下一步

在当前 `codex/map-visual-focus` 分支上做 **Phase 0 成都原型**，不先引入新依赖。原型需要同时给出：真实轨道版、真实轨道 + 轻量锚点版，以及当前版三张可对比截图；确认视觉方向后再投入全城市生成器。`高`

## 10. 资料来源

### Tier 1：官方规范、官方文档与维护者资料

1. [OpenStreetMap — Relation:route](https://wiki.openstreetmap.org/wiki/Route_relation)
2. [OpenStreetMap — Public transport](https://wiki.openstreetmap.org/wiki/Public_transit)
3. [OpenStreetMap — Overpass QL](https://wiki.openstreetmap.org/wiki/OverpassQL)
4. [OpenStreetMap — Downloading data](https://wiki.openstreetmap.org/wiki/Downloading_data)
5. [OpenStreetMap Foundation — Attribution Guidelines](https://osmfoundation.org/wiki/Licence/Attribution_Guidelines)
6. [OpenStreetMap Foundation — Tile Usage Policy](https://operations.osmfoundation.org/policies/tiles/)
7. [IETF RFC 7946 — The GeoJSON Format](https://www.rfc-editor.org/info/rfc7946/)
8. [MapLibre — Optimising Performance for Large GeoJSON](https://maplibre.org/maplibre-gl-js/docs/guides/large-data/)
9. [Protomaps — PMTiles Concepts](https://docs.protomaps.com/pmtiles/)
10. [Felt — Tippecanoe](https://github.com/felt/tippecanoe)
11. [Caddy — file_server](https://caddyserver.com/docs/caddyfile/directives/file_server)
12. [北京市人民政府 — 地图审核管理规定](https://www.beijing.gov.cn/zhengce/zhengcefagui/qtwj/201712/t20171206_1162174.html)
13. [上海市规划和自然资源局 — 规范使用地图法律知识](https://ghzyj.sh.gov.cn/hyxw/20210903/9093fbde4603462db0cedb3d4772b810.html)

### Tier 2：一手研究

14. [Cuevas et al. — North-Up versus Track-Up Orientation Map Display](https://doi.org/10.1177/154193120104502322)
15. [Bast et al. — Large-scale Generation of Transit Maps from OpenStreetMap Data](https://doi.org/10.1080/00087041.2024.2325761)
