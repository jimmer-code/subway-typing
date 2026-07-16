# subway-typing 项目维护指南

更新日期：2026-07-16

这份文档面向第一次接手仓库的维护者或 AI。读完后应当能够理解现有功能，定位修改范围，在本地验证，并通过正式流程发布而不破坏排行榜数据。

## 1. 产品现状

subway-typing 是一个以中国城市地铁线路为场景的站名打字游戏。当前版本支持深圳、北京、上海、广州、成都、西安、重庆、南京、杭州、长沙、青岛和武汉十二个城市、三种输入方式和两种已开放玩法。

### 页面与职责

| 页面 | 职责 |
| --- | --- |
| 首页 | 切换城市、输入方式、双拼方案和主题；以「限时挑战 / 自由模式」作为两个同级入口；用真实站点坐标与居中的城市边界展示全城线路及通关点亮状态 |
| 游戏准备页 | 为自由模式（adventure）选择线路、出发站和方向；为限时挑战（loop）选择线路。自由模式准备页会读取本地通关线路，用金色 ✦ 与简短文案展示「已点亮」进度，不与排行榜混用 |
| 游戏页 | 展示当前站名、拼音或汉字输入目标、连续巡航地图、计时和输入反馈；须显式点「开始」或按 Space 后才计时与收键；站牌旁有「拼写有误？」入口；站牌不重复展示分词拼音；列车沿正北朝上的 OSM 真实轨道曲线行进，位置与「开往 · 当前输入站」对齐 |
| 结算页 | 展示本地成绩，允许重开、返回首页或主动发榜 |
| 线路页 | 查看城市线路和站点 |
| 排行榜页 | 切换城市、环线/冒险/AI 榜、输入方式、本周/总榜，并修改匿名昵称；人榜超速成绩会进入 AI 榜，WPM ≤ 600 时可主动认领回人榜 |

### 已开放玩法

自由模式（内部模式名 `adventure`）没有固定时限。玩家可从线路端点出发，也可搜索当前城市内任意站点后选择一个方向，必须完成这段连续旅程才能发榜。准备页会按当前输入方式提示路线是否达到冒险榜最低目标输入量；短路线仍可练习，但不能发榜。整线通关后写入 `clearLine`，首页地图点亮官方线色，自由模式准备页对应线路显示金色 ✦。

限时挑战（内部模式名 `loop`）固定 60 秒。玩家选择一条线路，在时间内尽可能完成更多站点。

随机模式、区间指定和一线贯通仍是未开放入口，不应在文档或 UI 中描述为可用功能。

### 输入规则

- 全拼和双拼只接受正确的下一个键；错键不写入已输入内容，只触发错误反馈。
- 错误状态下按退格只清除错误反馈，不删除已经正确输入的字符。
- 汉字模式依赖系统 IME，通过隐藏输入框接收上屏文本。
- 站名中的数字在所有输入方式中都可输入。
- **装饰标点不参与输入**：站名展示可保留间隔号、括号、顿号等（如「一大会址·黄陂南路」），但 `typing-engine` 的 `stripStationNameForInput` 会从汉字目标串中去掉这类符号，只保留汉字 / 数字 / 字母（字母统一小写）。客户端生成目标与服务端重放共用同一函数，改剥离规则会影响匹配与计分，必要时须升级规则版本。
- WPM 口径是每分钟正确按键数，不采用英文打字常见的除以 5 口径。
- `wpmRaw = correctKeys / elapsedMinutes`，`accuracy01 = correctKeys / totalKeys`，基础分是 `round(wpmRaw × accuracy01²)`。环线榜直接按基础分排名；冒险榜 r2 再把基础分乘以持续系数和路线系数得到旅程分。API 和界面的 WPM 是 `wpmRaw` 四舍五入后的展示值。

### 开局门闩

进入游戏页后处于「待开始」：地图与站牌可见，**不计时、不接收输入轨迹**。玩家点击「开始」按钮，或在未开局时按 Space / Enter，才进入计时与输入。按钮文案为「开始 / Space」。换局或重开会再次回到待开始。上报拼写弹窗打开时不处理游戏键位。

## 2. 一局游戏的数据流

```text
选择路线
  ↓
请求一次性排位局；失败时降级为普通练习
  ↓
进入游戏页（待开始：不计时、不收键）
  ↓
玩家点「开始」或 Space / Enter
  ↓
计时开始，浏览器内记录 key / commit / backspace 轨迹
  ↓
结算并先保存本地成绩
  ↓
用户主动点击“发到排行榜”
  ├── 首次：填写昵称 → 保存匿名昵称
  └── 非首次：直接继续
  ↓
服务端重放轨迹并计算成绩
  ↓
写入个人最佳 → 跳转到对应排行榜
```

关键行为：开局会创建排位局，但结算不会自动上传。输入轨迹只在用户点击发榜后提交。这个区别是明确的产品决定。计时起点是玩家显式开始，不是进入游戏页的瞬间。

如果创建排位局或提交失败，游戏和本地成绩不受影响。只有成功提交并通过服务端验证的成绩会进入公开榜单。

## 3. 代码模块地图

| 模块 | 维护内容 |
| --- | --- |
| Home page 与 `HomeCanvas` | 首页状态、城市切换、地图背景和通关线路点亮 |
| Play page | 玩法准备（含冒险通关 ✦）、排位局创建、昵称弹窗、发榜和成功后的排行榜跳转 |
| `TypingGame` | 游戏状态机、`gameStarted` 门闩、输入采集、地图联动、统计与结算、站牌旁拼写上报入口 |
| `SpellingReportDialog` | 拼写反馈弹窗（portal 到 `document.body`），建议写法必填 |
| `MetroMap`、`map-path` 与 `map-scene-loader` | 游玩地图相机、真实轨道/直线降级、列车沿线采样（与当前输入站对齐）、单城场景按需加载、城市语境图层和屏幕标签 |
| `typing-engine` | 目标串生成（含装饰标点剥离）、按键匹配、退格、汉字上屏和基础统计 |
| `shuangpin` | 六套双拼映射与方案名称 |
| `storage` | localStorage 设置、解锁、`clearLine` / `getClearedLineIds` 通关和本地成绩 |
| `metro-data` 与城市 JSON | 城市、线路、站序、坐标、线路色和拼音数据 |
| leaderboard client/types | 前端 API 客户端、共享请求和响应类型、规则版本 |
| leaderboard server | Hono 路由、匿名身份、限流、榜单查询和写入、拼写上报、AI 榜认领 |
| leaderboard scoring | 服务端重放输入轨迹、路线校验、计分和异常成绩检测（WPM > 600 改道 AI 榜） |
| leaderboard database | SQLite 初始化、索引和兼容性迁移 |

Next.js 使用 `output: "export"`。新增需要服务端运行时的功能时，不要创建依赖 Next.js server 的 Route Handler；应评估是否加入现有 sidecar API。

### 城市数据与拼音

城市线路数据来自 `src/data` 中的城市 JSON。每条线路包含稳定的线路 ID、展示名、官方色和有序站点；每个站点包含中文名、连写拼音、分音节全拼及地图坐标。换乘信息由同名站点所属线路生成。

#### 数据权威来源（2026-07-16 起）

| 层 | 权威源 | 说明 |
| --- | --- | --- |
| 站名、站序、是否开通 | **高德地铁图** `map.amap.com/service/subway` | 开通站 `su != "0"`；只对齐项目内已有可玩线路，不自动加新线 |
| 轨道几何、站坐标校准 | **OpenStreetMap**（Overpass 缓存） | 场景曲线与 `correct_map_station_outliers` 吸点 |
| 拼音多音字 | `data/pinyin_overrides.py` | 覆盖 pypinyin 默认读音 |

交叉验证与批量对齐脚本：`data/align_metro_to_amap.py`（需 anaconda 的 pypinyin + zhconv）。高德是**展示名与站序**的验收基准；OSM 是**几何**基准。二者站名不一致时优先跟高德，再靠 OSM 名匹配吸坐标。

每座城市在数据目录中另有 `{city}-map-scene.json` canonical 场景：它把 OpenStreetMap 轨道 way、水系、主要道路和少量城市地标预处理为与该城站点数据相同的正北朝上坐标。生成器把它们发布为 `public/map-scenes/{city}.{sha256前12位}.json` 及 `.json.gz` 确定性压缩副本，并把 URL、完整 SHA-256 和尺寸写入数据目录中的 `map-scene-manifest.json`。准备页 mount 后只预加载当前城市；开局不等待地图，而是快照已经完成的场景。慢请求若在开局时仍未完成，本局保持降级而不会中途热切换；网络失败或文件异常会在当前页面模块生命周期内缓存为失败，刷新页面后才重新请求。`MetroMap` 自动回退到城市 JSON 内嵌曲线，再回退到相邻站点直线，不阻断游戏。这些请求始终命中本站 Caddy 静态文件，不会在运行时请求 OSM 或占用排行榜 sidecar。**发布目标是 12 城 `quality.summary.fallbacks === 0`**，不要带着大量 straight fallback 上线。

生成器会先用线路站名重合度排除邻城同号线路和站台边线，再在并行上下行轨道的邻近候选中选择合理最短路径；每段 OSM 曲线只用旋转与等比缩放校准端点，不对路径中段做剪切变形，因此也能兼容上海少量沿线插值坐标。列车和“开往”标签使用屏幕像素尺寸，不随手机 SVG 视口缩小；标签固定跟随列车并展示当前输入站名，用户只看地图也能继续输入。

**列车位置与站牌语义对齐**（`MetroMap` 旅程坐标）：站牌文案是「开往 · 当前输入站」。设 `currIdx` 为当前目标站下标、`progress` 为该站输入进度（0–1）：

- 打第 0 站时：`journey = 0`，列车停在起点，打完才出发；
- 打第 `k`（k≥1）站时：`journey = (k - 1) + progress`，列车在段 `(k-1)→k` 上驶向第 k 站；
- 无 OSM 曲线时同样在「上站 → 当前站」直线上插值，而不是「当前站 → 下一站」。

旧公式 `journey = currIdx + progress` 会让车提前开向下一站，和「开往」文案错一站；不要改回。输入进度按字符离散变化，视觉进度则在每帧平滑逼近；列车始终使用视觉进度在轨道上的采样点。正常顺序到站使用连续巡航镜头：列车锚点固定，缩放参考前方三段线路，连续输入期间锁定，停顿一秒后才允许以 10% 死区和低速缓动重新取景，单次调整不超过 20%；只有跨站跳转或重开较远进度才触发明显对焦。顶部以“下一站”说明后续目标；地图输入标签的优先级高于地标，同位置别名不渲染，剩余标签在每帧屏幕坐标中检测碰撞并自动隐藏低优先级项。长路线末段应保持流畅：地图绘制与相机更新走 rAF，避免随每次按键触发整树 React 重渲染导致掉帧。

城市列表还需要在 `metro-data` 的城市映射和展示顺序中登记。只增加 JSON 而不登记，页面不会生成该城市的静态路由。

首页不会修改城市 JSON 中供游戏地图使用的真实坐标。`HomeCanvas` 对所有城市都直接使用站点原始 `x/y`，并把线网与当前城市边界统一等比缩放、居中放入画布。深圳沿用手工校准的 OSM 边界；其他十座城市读取 `city-boundaries.json` 中经过简化和居中的行政边界。边界只服务首页背景，不参与游戏路线计算。所有线路默认使用灰色，只有 `clearLine(city, lineId)` 记录的整线通关结果才叠加官方色。同一套 `getClearedLineIds(city)` 也驱动自由模式准备页的金色 ✦ 与「N / 总线路已点亮」文案；通关只存浏览器 localStorage，不上传服务端。

`data` 目录中的 Python 脚本是离线数据工具，不参与网站运行：

- `generate_city_metro.py` 可从 OpenStreetMap Overpass 生成北京、上海、广州、成都、西安、重庆、南京、杭州、长沙和青岛数据；新城市通过运营线路白名单排除建设中线路、邻近城市线路和跨线快车，并把重庆支线拆成独立可玩路径；
- `align_metro_to_amap.py` 用高德地铁图 JSON（`map.amap.com/service/subway`）对齐 12 座中国城市的站名与站序：只改现有可玩线路，不新增未收录线路；开通站以 `su != "0"` 为准；新增站坐标在相邻已知站之间插值/外推（端点外推用固定步长，避免多站叠在同一坐标）。需要 anaconda/pypinyin + zhconv：`/Users/jimmymacmini/anaconda3/bin/python data/align_metro_to_amap.py`；
- **站名对齐后的推荐流水线**：`align_metro_to_amap.py` → 对各城 `correct_map_station_outliers.py --threshold 5`（把插值站吸到 OSM）→ `generate_city_map_scenes.py --all`（或按城）→ `npm run test:maps` 与 `--all --validate-only`。目标是 `fallbacks=0`、站段数 = Σ(站数−1)、gzip ≤ 60 KiB，避免游玩落到直线降级；
- `build_cities_from_osm_nodes.py` 用静态站序和预先下载的 OSM 节点生成北京、上海和广州数据；
- `generate_city_boundaries.py` 从公开行政区 GeoJSON 生成除深圳外的首页边界，保持北向和边界纵横比，再围绕各城市现有线网居中；
- `generate_city_map_scenes.py --all --refresh` 从 Overpass 拉取 12 城运营线路的轨道 way 和每城精选水系/主干路，拟合到现有站点坐标并生成 `{city}-map-scene.json`；同时写出带内容哈希的 `public/map-scenes` 资源、预压缩 gzip 与 `map-scene-manifest.json`。可重复使用 `--city` 只生成一个批次，不加 `--refresh` 时复用 `.cache/osm`，`--all --validate-only` 可在无网络和无缓存时检查已提交场景与发布产物一致。生成和校验都会以最终 compact UTF-8 payload 执行每城 gzip 不超过 60 KiB 的硬门禁；其他质量校验包括正北朝上、逐线路回退比例、路径中段边界和绕行长度、投影残差、上下文与地标，并在 `quality` 中保留 relation ID、异常投影站点和安全降级统计；`generate_chengdu_map_scene.py` 保留为成都兼容入口；
- `correct_map_station_outliers.py --city shanghai --threshold 120` 在审查过旧插值坐标后使用：它复用已过滤的 relation 和本地 OSM 缓存，迭代校正超过阈值的站点，并在写入前支持 `--dry-run`。高德对齐后若出现「多站同一坐标」或场景 straight fallback，优先用较低阈值（如 `5`）全城校正再重生成场景；
- 深圳的站序与拼音主数据仍采用项目内既有数据源，但运行时 OSM 场景与其他十城共用上述生成器；
- `pinyin_overrides.py` 是多音字和特殊地名读音的权威覆盖表。

### 地图场景维护流程

地图场景是“离线生成、构建期校验、运行时静态读取”的资产，不是发布时临时从 OSM 拉取的数据。正常发布只验证仓库中已经提交的 12 城 canonical 场景、版本化 JSON、确定性 gzip 和 manifest；因此 Overpass 不可用不会拖慢或阻断线上发布。

更新单城场景时按以下顺序操作：

1. 使用 `--city <city>` 重新生成目标城市；默认优先复用本地 OSM 缓存，只有缓存缺失时才联网。
2. 只有明确需要刷新 OSM 源数据时才加 `--refresh`。可重复传入 `--city` 生成一个小批次；不要为了单城改动无差别刷新 12 城。
3. 生成器会在目标城市通过质量和 60 KiB gzip 门禁后，重新打包全部已有 canonical 场景，更新内容哈希文件、预压缩副本和 manifest。不要手改哈希文件或只提交其中一部分。
4. 审查 diff 中的线路匹配、回退段、投影异常、地标和文件尺寸；`gzipBytes` 必须不超过 `61440`。
5. 运行 `npm run test:maps`、全城 `--validate-only` 和生产构建，再在准备页确认只请求当前城市，开始游戏时确认真实曲线可用。
6. 最后在浏览器 DevTools 中临时阻断当前场景 URL 后刷新页面并开局。不要改动或删除仓库资产；404、请求失败或尚未加载完成都不得阻断开局，当前局应继续使用内嵌曲线或相邻站点直线。解除阻断并刷新页面后，应重新加载真实场景。

例如，使用已有缓存重新生成上海场景并做离线全城校验：

```bash
python3 data/generate_city_map_scenes.py --city shanghai
npm run test:maps
python3 data/generate_city_map_scenes.py --all --validate-only
npm run build
```

`--validate-only` 不访问网络和 OSM 缓存，也不需要完整数据生成链的可选依赖，适合 CI 与部署机。它会核对最终 compact payload、manifest 身份、SHA-256、原始/压缩尺寸、确定性 gzip 和过期本地产物；任一城市超预算或文件不同步都会让构建失败。

新增城市时，除了城市线路和场景配置，还要同步更新城市注册顺序、静态路由、生成器支持列表、部署脚本预期城市数和本文档。不能只把一个 JSON 放进数据目录。

#### 十二城数据口径（截至 2026-07-16，已按高德对齐并重建场景）

站名/站序以高德开通图为准；**未收录**的高德新线（如北京 3/12/19、上海 14/15、武汉 12 等）仍故意不进游戏，除非产品决定加线并登记 `metro-data`。

| 城市 | 可玩线路（约） | 唯一站 | 要点 |
| --- | ---: | ---: | --- |
| 深圳 | 17 | 351 | 含 6 支线、20 号线等现网运营线 |
| 北京 | 18 | 359 | 含昌平/大兴/房山/亦庄；**不含**高德 `su=0` 的八角游乐园；6 号线东延至潞阳；16/昌平按高德站序 |
| 上海 | 16 | 352 | 站名跟高德改名（如浦东1号2号航站楼、国家会展中心、上海松江站、向城路）；10/17/18 按高德补站 |
| 广州 | 16 | 279 | 3 与 3b 分拆；礌岗等错字已修；5/7/11/13/14 按高德延伸与改名 |
| 成都 | 16 | 350 | 副名/括号跟高德；2 号线去掉未运营段站；连续重复站名已去重 |
| 西安 | 12 | 247 | 含 15 号线、西安东站；括号统一半角 |
| 重庆 | 15 | 271 | 3 空港/6 东站/国博/江跳/璧铜/环线独立可玩；去掉高德未开通站 |
| 南京 | 14 | 249 | 含 S2；S 线副名跟高德；**10 号线按高德全运营站序**（东麒路—雨山路） |
| 杭州 | 12 | 253 | 1–10、16、19；**含**高德已标开通的独城生态公园；不含 11 与城际 |
| 长沙 | 6 | 140 | 1–6；3 号线至湘潭北站；站名副称跟高德 |
| 青岛 | 8 | 172 | 1–4/6/8 + 蓝谷/西海岸；括号半角化 |
| 武汉 | 12 | 271 | 1–8/11/16/19/21；站名**简体**（修 OSM 繁体）；不含 12 号线环线 |

后续线路开通或高德改名时：

1. 跑 `align_metro_to_amap.py`（或 `--city`）；
2. 各城 `correct_map_station_outliers.py --threshold 5`；
3. `generate_city_map_scenes.py --all`（或按城）；
4. `test:maps` + `--validate-only` + `npm run build`；
5. 正式 `deploy.sh`。

若 OSM 生成器白名单与高德冲突，以**已提交的 JSON + 高德**为准，并回写 `CITY_ALLOWED_LINE_IDS` / 别名表，避免下次 `generate_city_metro` 覆盖。

生成器可能同时改变站序、坐标、线路色和拼音。不要为了修一个读音就无检查地重生成整座城市；先更新覆盖表，再运行适用脚本，并逐项审查 JSON diff。数据变更后至少检查站点搜索、正反方向冒险路线、换乘站合并、地图位置和生产构建。

### 开局按钮与 CSS（LightningCSS 坑）

「开始 / Space」依赖 `globals.css` 中的 `.game-start-overlay` / `.game-start-btn`。

- **禁止**在 `color-mix(...)` 参数里写 `var(--token, #hex)` 这种带 hex 回退的形式：LightningCSS / Tailwind v4（尤其 `next dev` Turbopack）可能**整段丢掉规则**，按钮变成页顶无样式裸 HTML，表现为「没法输入」。
- 可靠写法：先给 overlay 一个普通 `rgba`/`background` 兜底，再在 `@supports (background: color-mix(...))` 里写增强渐变；`var()` 回退用已在 `:root` 定义的 token，不要塞裸 `#hex`。
- 改完样式后必须用 **`npm run build`** 检查 `out/_next/static/chunks/*.css` 是否仍含 `game-start-btn`，不要只靠 dev 肉眼。

## 4. 浏览器状态与匿名身份

### localStorage

| Key | 内容 |
| --- | --- |
| `subway-typing:settings` | 输入方式、双拼方案和声音等设置 |
| `subway-typing:city` | 当前城市 |
| `subway-typing:unlocked` | 解锁站点、通关线路和本地成绩 |
| `subway-typing:theme` | 日间或夜间主题 |

本地进度与排行榜身份彼此独立。删除 localStorage 会清空本地进度，但不一定改变排行榜身份。

### 匿名车票

排行榜使用名为 `st_guest` 的随机 Cookie：

- HttpOnly，前端 JavaScript 无法读取；
- 生产环境启用 Secure；
- SameSite 为 Lax；
- 有效期一年；
- 服务端只保存 token 的 SHA-256，不保存原始 token；
- 公共身份由昵称和六位公开 tag 组成。

清除 Cookie 后会生成新身份。当前没有登录、账号合并或跨设备同步功能。

首次创建排位局会签发匿名车票，并暂用 `乘客·TAG` 作为生成昵称。第一次主动发榜时，前端会要求设置 2–12 个字素的昵称。昵称会进行 NFKC 规范化并拒绝控制字符，之后可在排行榜页修改。

## 5. 排行榜规则

环线榜规则版本为 `1`，冒险榜规则版本为 `2`。规则版本参与榜单键，避免计分或校验方式改变后污染旧榜。

### 榜单隔离

```text
环线榜：ruleset + loop + city + line + input method
冒险榜：ruleset + adventure + city + all + input method
```

环线和冒险绝不能混榜。冒险榜不按线路拆分，比较同一城市内不同连续路线的旅程分。双拼的六个方案共用 `shuangpin` 榜，但条目保留具体方案用于展示。

每个榜单同时维护：

- 上海时区 ISO 周对应的本周榜；
- 不过期的总榜；
- 每位匿名玩家在每个周期只保留一条个人最佳。

### 环线 r1

环线分数是 `round(wpmRaw × accuracy01²)`，其中 `wpmRaw = correctKeys / elapsedMinutes`、`accuracy01 = correctKeys / totalKeys`。排序依次比较：

1. 总分高；
2. 准确率高；
3. 完成站数多；
4. 达成时间早；
5. 内部玩家 ID，用于稳定排序。

### 冒险 r2

`targetUnits` 是完成冻结路线所需的规范目标输入量，由服务端计算，不能使用客户端上传值，也不能用会因退格重打而重复累计的 `correctKeys` 代替。

| 输入方式 | `targetUnits` 口径 | 最低参榜 | `referenceUnits` |
| --- | --- | ---: | ---: |
| 全拼 | 所有站名规范全拼目标串的字符数 | 100 | 300 |
| 双拼 | 按本局双拼方案转换后的目标按键数 | 60 | 180 |
| 汉字 | 所有站名目标汉字和数字的字符数 | 30 | 80 |

低于门槛的路线仍可正常练习和保存本地成绩。准备页会提前显示还差多少目标输入；创建排位局接口返回 `422 adventure_route_too_short`，错误详情包含当前值和门槛，因此绕过前端也不能把短路线写入公开榜。

计分口径：

```text
accuracy01 = correctKeys / totalKeys
wpmRaw = correctKeys / elapsedMinutes
基础分 = round(wpmRaw × accuracy01²)
持续系数 = min(1, elapsedMs / 30000)
路线系数 = 0.75 + 0.25 × min(1, √(targetUnits / referenceUnits))
旅程分 = round(基础分 × 持续系数 × 路线系数)
```

持续系数让不足 30 秒的短局按实际持续时间折算；路线系数范围为 `0.75–1.00`，达到标准输入量后不再增加。最终排序和个人最佳判断使用完全相同的顺序：

1. 旅程分高；
2. 准确率高；
3. WPM 高；
4. `targetUnits` 高；
5. 达成时间早；
6. 内部玩家 ID，用于稳定排序。

排行榜和发榜后的结算页以旅程分为主数字，以“完成站数 · WPM · 准确率”为副行。基础分保留在 API 和数据库中，用于解释结果以及保证历史回填与新提交使用同一口径。

API 使用不透明游标分页，每次最多返回 100 条；当前页面只展示前 50 条，尚未实现“加载更多”。

### 服务端验证

服务端不接受客户端提供的分数。提交内容是带相对时间的输入事件：

- `key`：全拼或双拼按键；
- `commit`：系统 IME 上屏内容；
- `backspace`：退格。

服务端使用排位局创建时冻结的城市、线路、路线、输入方式、双拼方案和规则版本进行重放。冒险路线必须是同一线路上连续、方向一致的站点，而且只有完成整段已签发路线才能提交。环线局在 60 秒结束前不能提前提交，完整打完线路除外。

单局最多 5,000 个事件。环线输入窗口为 60 秒并允许少量调度余量；冒险输入最长 40 分钟，排位局 45 分钟过期。环线排位局 5 分钟过期。

人榜提交若服务端重放 WPM **> 600**，会标 `impossible_speed` 并自动改道进入 AI 榜（不再丢弃成绩）。不足 1 秒内完成至少 20 个正确键的成绩会进入 `quarantined`，不会公开显示。AI 榜成绩仅当 WPM **≤ 600** 时允许玩家主动「认领回人榜」。提交接口要求幂等键；同一排位局和同一幂等键重复请求会返回第一次结果。

### 拼写反馈（拼音纠错）

游戏页站牌区域提供唯一的「拼写有误？」入口（不要再加顶部冗余入口）；弹窗经 portal 挂到 `document.body`。用户可上报当前站的 `fullPinyin` / `pinyin` / `name` / `other` 问题；**建议写法必填**。接口为 `POST /api/leaderboard/v1/spelling-reports`，写入 SQLite 表 `spelling_reports`（status=`open`）。不公开列表、不自动改生产数据。

处理流程：查 open 记录 → 核对后写入 `data/pinyin_overrides.py` 或城市 JSON → 重生数据并发版 → 把记录标为 accepted/rejected。

本地查看示例：

```bash
sqlite3 .data/leaderboard.sqlite "SELECT created_at, city, station_name, field, current_value, suggested_value, note FROM spelling_reports WHERE status='open' ORDER BY created_at DESC LIMIT 20;"
```

生产库路径为 `/var/lib/subway-typing/leaderboard.sqlite`。限流：同 IP 约 5 次/小时、20 次/天。

### 修改规则时

以下变更必须升级对应模式的 `LEADERBOARD_RULESET_VERSIONS`：

- 计分公式或 WPM 口径；
- 输入匹配、退格或汉字上屏的判定；
- 路线完成条件；
- 榜单划分维度；
- 排序主指标；
- 异常成绩阈值会影响公开结果时。

同时更新共享类型、API 契约、服务端测试和架构决策。只改 UI 文案或布局不需要升级规则版本。

## 6. 数据库与接口

SQLite 核心表：

| 表 | 用途 |
| --- | --- |
| `players` | 匿名 token 哈希、公开 tag、昵称和最近访问时间 |
| `ranked_runs` | 一次性排位局、冻结规则、过期时间、状态和幂等结果 |
| `leaderboard_entries` | 本周与总榜的个人最佳（含人榜 / AI 榜分流字段） |
| `leaderboard_migrations` | 一次性榜单回填的幂等标记与统计 |
| `spelling_reports` | 用户上报的站名/拼音纠错建议（open / accepted / rejected） |

数据库启用外键、5 秒 busy timeout、WAL 和 `synchronous=NORMAL`。启动时会创建表并执行向后兼容的轻量迁移。

API 基址为 `/api/leaderboard/v1`，主要端点：

| 方法 | 端点 | 用途 |
| --- | --- | --- |
| GET | `/health` | 健康状态和规则版本 |
| POST | `/runs` | 创建一次性排位局并按需签发匿名车票 |
| POST | `/runs/{runId}/finish` | 重放输入轨迹并写入个人最佳（超速可改道 AI 榜） |
| GET | `/entries` | 查询一个榜单 |
| GET | `/me` | 获取当前匿名身份 |
| PATCH | `/me` | 修改昵称 |
| POST | `/me/claim-human` | 将本人 AI 榜成绩认领回人榜（仅 WPM ≤ 600） |
| POST | `/spelling-reports` | 提交站名/拼音拼写反馈 |

详细字段、状态码和错误结构以 [OpenAPI 契约](leaderboard-openapi.yaml)为准。

默认限流：同一匿名身份与每日 IP 哈希每分钟最多创建 20 局，每小时最多完成 90 局。应用不存储原始 IP。

## 7. 本地开发与验证

### 推荐启动方式

```bash
npm install
npm run dev:all
```

`dev:all` 同时启动 Next.js 和排行榜 API，并把浏览器端 API 地址指向本地 `4320` 端口。API 默认把数据写到 `.data/leaderboard.sqlite`。

可用环境变量：

| 变量 | 用途 | 默认值 |
| --- | --- | --- |
| `NEXT_PUBLIC_LEADERBOARD_API_URL` | 浏览器端 API 基址 | `/api/leaderboard/v1` |
| `LEADERBOARD_PORT` | API 监听端口 | `4320` |
| `LEADERBOARD_DB` | SQLite 文件 | `.data/leaderboard.sqlite` |
| `LEADERBOARD_IP_HASH_SECRET` | IP 限流 HMAC 密钥 | 仅适合本地开发的固定值 |
| `LEADERBOARD_ALLOWED_ORIGINS` | 逗号分隔的 CORS 来源 | 本地地址和生产域名 |

### 修改后的最低验证

```bash
npm run test:maps
npm run test:leaderboard
python3 data/generate_city_map_scenes.py --all --validate-only
npx tsc --noEmit
npm run lint
npm run build
npm run build:leaderboard
# 生产 CSS 必须仍包含开局按钮（防 LightningCSS 丢规则）
rg -l "game-start-btn" out/_next/static/chunks/*.css
```

排行榜或打字引擎变更至少要覆盖：

- 客户端伪造分数不会影响服务端结果；
- 重复提交的幂等性；
- 昵称校验；
- 环线与冒险榜单隔离；
- 冒险连续路线与完成条件；
- 两种模式各自的排序；
- 上海周榜边界。

地铁数据 / 地图场景变更至少要覆盖：

- 12 城 manifest 与 `public/map-scenes/{city}.{hash12}.json(.gz)` 一一对应；
- 各城 `fallbacks === 0`、站段数 = Σ(站数−1)、gzip ≤ 60 KiB；
- 抽样：准备页站序、开局「开始 / Space」可见、进局后请求**当前** hash 场景 200；
- 高德改名站的拼音与换乘合并是否正确。

本地手测应使用 `localhost`。不要自动化用户的主 Chrome profile。

## 8. 生产部署与运维

生产架构：

```text
typing.lemonation.cloud
├── Caddy file_server → 静态前端
└── Caddy reverse_proxy /api/leaderboard/v1/*
      → 127.0.0.1:4320
      → subway-typing-leaderboard.service
      → SQLite 持久化目录
```

使用唯一的正式发布入口：

```bash
bash ~/ops-hub/deploy/subway-typing/deploy.sh
```

发布入口使用 `${TMPDIR:-/tmp}/subway-typing-deploy.lock` 本地互斥锁，同一工作机、同一 `TMPDIR` 下的第二个发布会直接退出；它不是远端分布式锁，不能阻止另一台工作机同时发布。看到“another deployment is already running”时先确认是否仍有发布进程；只有确定上一次是异常退出且没有同步任务后，才能清理遗留锁。不要绕过锁并行运行脚本。

该脚本会：

1. 校验全部城市的场景、manifest、内容哈希、gzip 文件和 60 KiB 预算，再执行 Next.js 静态构建；
2. 用 esbuild 生成 Node 20 的排行榜生产包；
3. 通过 SQLite backup API 对含 WAL 的生产库生成时间戳一致性备份；
4. 先增量同步版本化地图与 Next 静态资源，再同步其他静态文件和 API 运行包；
5. 安装 `better-sqlite3` 原生运行依赖；
6. 安装并重启 systemd 服务，随后执行 `integrity_check`、检查冒险 r2 迁移标记并打印冒险 r1/r2 条目总数供人工核对；
7. 安装 Caddy 托管片段并验证配置；
8. 检查首页、排行榜页、健康接口、地图 gzip/immutable 响应和服务状态。

发布后建议再人工冒烟（脚本已覆盖部分）：

```bash
# 新场景 hash 必须 200（以 manifest 为准）
curl -sS -o /dev/null -w "%{http_code}\n" \
  "https://typing.lemonation.cloud/map-scenes/guangzhou.cbc804753431.json"
# 健康与规则版本
curl -sS "https://typing.lemonation.cloud/api/leaderboard/v1/health"
# 浏览器：/play/guangzhou/ 选线 → 应见「开始 / Space」；站名应跟高德（如 3 号线含海傍）
```

站名批量变更**不升级**排行榜 ruleset 版本（计分/匹配未改），但用户看到的路线与历史榜展示名可能不完全一致；服务端仍以开局冻结的站序重放。

关键生产资源：

| 资源 | 位置或名称 |
| --- | --- |
| 服务器 | ops-hub 中的 `tencent`，`43.131.233.151` |
| 静态站目录 | `/var/www/typing.lemonation.cloud` |
| API 运行目录 | `/opt/subway-typing-leaderboard` |
| SQLite | `/var/lib/subway-typing/leaderboard.sqlite` |
| systemd | `subway-typing-leaderboard.service` |
| Caddy 托管片段 | `/etc/caddy/subway-typing.caddy` |
| 私密环境变量 | `/etc/subway-typing-leaderboard.env` |

发布脚本不会删除 SQLite 数据。每次通过正式脚本发布且已有生产库时，脚本会在重启前于 `/var/lib/subway-typing/backups` 生成一份 WAL 一致性备份；首次无数据库时会明确跳过。不要把数据库放进应用运行目录，也不要在发布时使用 `rsync --delete` 覆盖持久化目录。备份当前不会自动清理；维护时应监控目录占用，只有在保留近期可恢复点并确认旧备份完整后才能人工归档或删除。

地图和 Next.js 内容哈希资源先上传、后发布引用它们的页面。Caddy 对有效哈希返回一年 `immutable`，并优先发送预生成 gzip；未知地图哈希返回 404，不会被 SPA fallback 误返回首页 HTML。地图请求由 Caddy 静态直出，不经过排行榜 sidecar。地图只清理当前 manifest 未引用且服务器 mtime 超过 370 天的文件；Next.js 静态文件按 mtime 超过 370 天清理，当前构建再次上传的文件会刷新 mtime。这个策略按文件年龄工作，不保证从“失去引用”之日起再保留完整 370 天。

若发布在生成备份后失败，先修复原因并重新运行同一发布脚本；单纯的构建、上传或 Caddy 失败不需要回滚数据库。不要在服务写入期间直接复制 SQLite 主文件作为备份。规则迁移回滚还必须同时协调应用版本和迁移逻辑，不能只恢复数据库。

### 数据库恢复

仅在确认生产数据库损坏并已选定正确备份时执行。以下流程先验证备份，再停服，把主库、WAL 和 SHM 一起移出 live 路径，最后从干净备份恢复；不要只覆盖主库而遗留旧 WAL/SHM。

```bash
ssh tencent
sudo -s
set -euo pipefail

DATA=/var/lib/subway-typing
BACKUP="$DATA/backups/leaderboard-predeploy-YYYYMMDDTHHMMSSZ.sqlite"
test -f "$BACKUP"
python3 - "$BACKUP" <<'PY'
import sqlite3, sys
db = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro&immutable=1", uri=True)
result = db.execute("PRAGMA integrity_check").fetchone()[0]
db.close()
if result != "ok":
    raise SystemExit(f"backup integrity_check failed: {result}")
print("backup integrity: ok")
PY

systemctl stop subway-typing-leaderboard.service
QUARANTINE="$DATA/recovery-$(date -u +%Y%m%dT%H%M%SZ)"
install -d -m 0700 "$QUARANTINE"
for name in leaderboard.sqlite leaderboard.sqlite-wal leaderboard.sqlite-shm; do
  test ! -e "$DATA/$name" || mv "$DATA/$name" "$QUARANTINE/"
done
install -o ubuntu -g ubuntu -m 0600 "$BACKUP" "$DATA/leaderboard.sqlite"

python3 - "$DATA/leaderboard.sqlite" <<'PY'
import sqlite3, sys
db = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro&immutable=1", uri=True)
result = db.execute("PRAGMA integrity_check").fetchone()[0]
db.close()
if result != "ok":
    raise SystemExit(f"restored integrity_check failed: {result}")
print("restored integrity: ok")
PY

systemctl start subway-typing-leaderboard.service
systemctl is-active subway-typing-leaderboard.service
curl -fsS http://127.0.0.1:4320/api/leaderboard/v1/health
```

任何一步失败都应保持现场，停止继续写入，并从 `QUARANTINE` 恢复原三件套或寻求人工审查。服务恢复后仍要执行下方 r1/r2 和迁移标记检查。

首次发布新的排行榜规则版本前必须先生成 SQLite 一致性备份。冒险 r2 的一次性迁移遵守以下约束：

- 扫描所有成功的 r1 冒险 `ranked_runs`，而不是只转换当时的个人最佳；
- 根据冻结路线重新计算 `targetUnits`，低于门槛的历史局只保留在 r1；
- 使用历史整数基础分计算旅程分，再重新选出每位玩家的本周和总榜最佳；
- 在单个事务中写入 r2，并记录 `adventure-r2-backfill-v1` 迁移标记；
- r1 条目不删除、不覆盖，重复启动不会再次执行全量回填；
- 部署前已签发的 r1 冒险局仍按冻结的 r1 规则完成；部署后新签发的冒险局自动使用 r2。

发布脚本不会自动比较备份与现库，也不会断言 r2 周榜/总榜非空。发布新规则后要人工核对：现库与发布前备份均通过 `integrity_check`；现库 r1 数量不低于备份基线；r2 的 week/all 条目符合预期；`adventure-r2-backfill-v1` 统计合理；健康接口按模式返回 loop `1`、adventure `2`；部署后新签发的冒险局写入 r2。

### 线上检查

```bash
curl -fsS https://typing.lemonation.cloud/api/leaderboard/v1/health
ssh tencent 'sudo systemctl is-active subway-typing-leaderboard.service'
ssh tencent 'sudo journalctl -u subway-typing-leaderboard.service -n 100 --no-pager'
```

预期健康响应包含 `{"status":"ok","rulesetVersion":"1","rulesetVersions":{"loop":"1","adventure":"2"}}`。

以下只读检查默认读取包含实时 WAL 的现库。检查发布前备份时，把路径换成备份文件并把最后一个参数从 `live` 改成 `backup`；备份模式使用 `immutable=1`，不会在备份旁创建 WAL/SHM。旧 r1 备份没有迁移表是正常情况，脚本会明确显示，而不是报错中断。

```bash
ssh tencent 'python3 - /var/lib/subway-typing/leaderboard.sqlite live' <<'PY'
import sqlite3, sys
if sys.argv[2] not in {"live", "backup"}:
    raise SystemExit("mode must be live or backup")
suffix = "&immutable=1" if sys.argv[2] == "backup" else ""
db = sqlite3.connect(f"file:{sys.argv[1]}?mode=ro{suffix}", uri=True)
print("integrity:", db.execute("PRAGMA integrity_check").fetchone()[0])
for row in db.execute("""
    SELECT substr(board_key, 1, 2) AS ruleset,
           CASE WHEN board_key LIKE '%|adventure|%' THEN 'adventure' ELSE 'loop' END AS mode,
           period, COUNT(*)
    FROM leaderboard_entries
    GROUP BY ruleset, mode, period
    ORDER BY ruleset, mode, period
"""):
    print(row)
has_migrations = db.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
    ("leaderboard_migrations",),
).fetchone()
if has_migrations:
    print("migration:", db.execute(
        "SELECT details_json FROM leaderboard_migrations WHERE id = ?",
        ("adventure-r2-backfill-v1",),
    ).fetchone())
else:
    print("migration: table absent (expected for a pre-r2 backup)")
db.close()
PY
```

如果首页正常但发榜失败，优先检查：

1. 排行榜 systemd 服务是否 active；
2. `127.0.0.1:4320` 的健康接口；
3. Caddy 是否仍把 API 路径转发到 sidecar；
4. SQLite 目录是否可由 `ubuntu` 写入；
5. 浏览器是否带上 `st_guest` Cookie；
6. 服务日志中的 request ID 和 API 错误码。

不要直接在服务器上临时修改 Caddy 或 systemd 后就结束。正式配置归 ops-hub 管理，修复应回写到发布资产并重新验证。

## 9. 已知边界与下一步候选

冒险榜 r2 已启用旅程分、最低目标输入量门槛和一次性历史回填，完整规则见 [冒险榜 r2 规则说明](../tasks/adventure-leaderboard-v2/README.md)。

- 没有账号登录、跨设备同步或匿名身份合并。
- 没有昵称审核、封禁或后台管理界面。
- 排行榜页面只展示前 50 名，API 已支持游标分页但 UI 没有“加载更多”。
- 排行榜不是实时推送，页面每 15 秒轮询并在重新聚焦时刷新。
- 清除 Cookie 会丢失排行榜身份；清除 localStorage 会丢失本地解锁和历史成绩。
- 汉字模式依赖设备的系统 IME。
- 上海少量未被 OSM relation 命中的新站仍保留既有坐标；18 号线缺失的两个区间使用逐段直线安全降级。
- 12 城均启用离线生成、构建期校验的 OSM 真实轨道曲线和城市语境图层；运行时不请求 OSM 或第三方地图服务，场景异常时仍保留逐段安全降级。
- 场景按城市独立请求，内容哈希文件由 Caddy 以一年 immutable 缓存和预压缩 gzip 直接返回；当前 manifest 引用的地图不会清理，未引用文件按服务器 mtime 超过 370 天后清理。
- 首页所有城市都带行政区背景；跨市运营线路可能自然延伸到当前城市边界之外。
- 音效默认关闭。

新增功能前先判断它属于纯静态前端、本地浏览器状态还是动态 sidecar。排行榜相关需求优先保持无需登录、主动提交、服务端核验和模式隔离这四个产品原则。
