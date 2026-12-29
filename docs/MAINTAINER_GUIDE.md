# subway-typing 项目维护指南

更新日期：2026-12-30

这份文档面向第一次接手仓库的维护者或 AI。读完后应当能够理解现有功能，定位修改范围，在本地验证，并通过正式流程发布而不破坏排行榜数据。

## 1. 产品现状

subway-typing 是一个以真实地铁线路为场景的站名打字游戏。当前版本支持香港、台北、伦敦及十五个中国大陆城市，共十八城、五种输入方式（粤拼仅香港、英文仅伦敦）、两种单机玩法，以及已上线的 1:1 联机对战。香港、台北和伦敦分别位于首页城市列表第一、第二、第三位（香港与台北站名采用官方繁体）；没有保存过设置的新访客默认使用香港粤拼，主动选中香港时优先粤拼，选中伦敦时固定使用英文。

### 页面与职责

| 页面 | 职责 |
| --- | --- |
| 首页 | 切换城市、输入方式、双拼方案和主题；以「自由模式 / 限时挑战 / 联机对战」作为三个同级入口；用真实站点坐标与居中的城市边界展示全城线路及通关点亮状态 |
| 游戏准备页 | 在同一个界面选择城市与线路；自由模式（adventure）还可选择出发站和方向，限时挑战（loop）直接从所选线路开局。自由模式准备页会读取本地通关线路，用金色 ✦ 与简短文案展示「已点亮」进度，不与排行榜混用 |
| 游戏页 | 展示当前站名、拼音或汉字输入目标、连续巡航地图、计时和输入反馈；须显式点「开始」或按 Space 后才计时与收键；顶部模式标签下方有「拼写有误？」入口；站牌不重复展示分词拼音；列车沿正北朝上的 OSM 真实轨道曲线行进，位置与「开往 · 当前输入站」对齐；矮视口（软键盘弹起或横屏）由 `visualViewport.height ≤ 520` 且视口宽度 ≤ 720 触发紧凑对战态：隐藏顶部票卡、PK 时对手与计时合并为一条、站牌去色带瘦身，中部让给地图——只收缩输入条上方元素，底部输入条位置不动，不触碰输入焦点。判定用 visualViewport 而非 max-height 媒体查询，是因为 iOS Safari（WebKit）未实现 `interactive-widget`，键盘弹起时布局视口不缩、媒体查询不命中，但 visualViewport.height 会真实缩小；安卓 Chrome 在 resizes-content 下两者同步缩小，同一判定兼容两端 |
| 结算页 | 展示本地成绩，允许重开、返回首页或主动发榜 |
| 1:1 PK 页 | 创建房间时在同一区域选择比赛城市与线路（切换比赛城市只更新本地表单并联动线路列表，不跳转路由，避免好友对战视图被重置）；等待页采用居中的房间信息层级，路线规则、配对码、复制邀请与有效期清晰分组；配对码和复制按钮都有明确的指针、按压和键盘焦点状态，复制写入「【地铁打字】1 对 1 PK 邀请 + 带 `?code=` 直达 URL」的短文案，并用自动消失的通知浮层反馈结果；房主会看到以服务端 TTL 为准的 10 分钟配对码有效期倒计时；好友打开链接后直接进入自动填码的加入界面；房主冻结线路和输入规则，双方准备后同步倒计时；比赛中在地图显示对手幽灵车和离屏方位，结算首屏突出「你赢了 / 你输了 / 平局」、判胜差距与双方成绩对照 |
| 线路页 | 查看城市线路和站点 |
| 排行榜页 | 切换全部城市/单城、环线/冒险/AI 榜、输入方式、本周/历史，并修改匿名昵称；跨城总榜每人只显示一条最佳并标出来源城市（限时还标线路）；人榜超速成绩会进入 AI 榜，WPM ≤ 600 时可主动认领回人榜 |

### 已开放玩法

自由模式（内部模式名 `adventure`）没有固定时限。玩家可从线路端点出发，也可搜索当前城市内任意站点后选择一个方向，必须完成这段连续旅程才能发榜。准备页会按当前输入方式提示路线是否达到冒险榜最低目标输入量；短路线仍可练习，但不能发榜。整线通关后由 `recordPlayResult` 写入打卡标记，首页地图点亮官方线色，自由模式准备页对应线路显示金色 ✦。

限时挑战（内部模式名 `loop`）固定 60 秒。玩家选择一条线路，在时间内尽可能完成更多站点。

1:1 PK 复用限时挑战的 60 秒玩法，但属于独立的娱乐局：只允许两人、双方使用完全相同的城市/线路/输入方式/双拼方案。入口分两种：「快速匹配」进入全拼公共 FIFO 队列，服务端原子配对后随机城市和合格线路（全线全拼目标字符 ≥220），双方 20 秒内确认准备，一方未准备或断线时守约玩家自动回到队首；「好友对战」沿用 6 位配对码邀请，房主冻结线路和输入规则。PK 结果只在内存房间内汇总，不写本地通关状态，不创建排位局，也不进入排行榜。MVP 断线即结束本局，不支持续局、观战、跨输入方式匹配或多实例房间同步；快速匹配第一版统一全拼，不按技能分或地区分池。

**跨线换乘**在自由模式选线页。规划器以城市 JSON 的相邻站为边，保留不同分支的到站状态，按换乘次数、站间区间数依次最小化。同权时按数据顺序选路。换乘使用同名站和换乘清单，缺少清单时要求同坐标。环线按数据中明确的站序连接。异名站间的步行接驳需要额外数据，例如济南东站与济南东站(济阳线)。缺少连接时界面提示更换车站。每段包含起终点的站序下标，交界站共用同一下标，输入一次就换线。

**行车复盘**在单机结算展示。每站从开局或上一站完成时开始计时，按正确键数计算 WPM。限时结束时只将未完站的错误纳入诊断。弱键按错误发生处的目标键统计，双拼按当前方案映射回原音节。至少 3 个有效完站时，站速不超过中位数 70% 的站进入慢站候选。专项按错误次数优先、慢站速度从低到高排序，同名去重后最多 5 站。点击「专练易错站」直接开练，地图逐站定位。逐站耗时与错误位置只在当局内存使用。

### 输入规则

- 全拼、粤拼、英文和双拼只接受正确的下一个键；错键不写入已输入内容，只触发错误反馈。
- 全拼实际输入使用无空格的 `pinyin`；游戏输入行用 `fullPinyin` 按音节显示空格，例如视觉上是 `bei jing`、实际连续输入 `beijing`。中文罗马字的视觉空格不消耗按键，客户端会忽略玩家额外按下的空格。
- 粤拼采用香港语言学学会 Jyutping。站点保存带声调、分音节的 `fullJyutping`，实际输入目标 `jyutping` 去掉空格与 1–6 声调数字；游戏输入行显示免声调、空格分音节的形式。粤拼只对香港开放，切换到其他城市或伪造非香港请求都会回退或被服务端拒绝。
- 双拼实际输入保持连续，游戏输入行按音节显示双拼码空格。
- 伦敦只开放英文输入。展示保留 TfL 正式站名，实际目标统一小写并保留一个规范单词空格；撇号和句点在词内移除，连字符、括号和 `&` 等其他标点只作为词边界、不参与输入。例如 `King's Cross St. Pancras` 的目标是 `kings cross st pancras`。客户端与服务端重放共用 `typing-engine` 的同一规则。
- 错误状态下按退格只清除错误反馈，不删除已经正确输入的字符。
- 汉字模式依赖系统 IME，通过隐藏输入框接收上屏文本。
- 游戏输入框在所有设备上都保留 `inputmode="text"`。「轻点打开键盘」入口按浏览器平台身份展示：Android、iPhone/iPad 和其他明确的移动 UA 显示；Windows、macOS 和 Linux 桌面浏览器保持桌面输入界面。iPadOS 会用 `MacIntel/Macintosh + maxTouchPoints` 兼容其桌面式 UA。视口宽度、`any-pointer`、`hover` 或单独的 `maxTouchPoints` 都不能作为移动平台判断条件，避免 Windows Chrome 等桌面环境误显示移动入口。
- 站名中的数字在所有输入方式中都可输入。
- **装饰标点不参与输入**：站名展示可保留间隔号、括号、顿号等（如「一大会址·黄陂南路」），但 `typing-engine` 的 `stripStationNameForInput` 会从汉字目标串中去掉这类符号，只保留汉字 / 数字 / 字母（字母统一小写）。客户端生成目标与服务端重放共用同一函数，改剥离规则会影响匹配与计分，必要时须升级规则版本。
- WPM 口径是每分钟正确按键数，不采用英文打字常见的除以 5 口径。
- `wpmRaw = correctKeys / elapsedMinutes`，`accuracy01 = correctKeys / totalKeys`，基础分是 `round(wpmRaw × accuracy01²)`。环线榜直接按基础分排名；冒险榜 r2 再把基础分乘以持续系数和路线系数得到旅程分。API 和界面的 WPM 是 `wpmRaw` 四舍五入后的展示值。

### 开局门闩

进入游戏页后处于「待开始」：地图与站牌可见，**不计时、不接收输入轨迹**。玩家点击「开始」按钮，或在未开局时按 Space / Enter，才进入计时与输入。按钮文案为「开始 / Space」。移动端必须在「开始」点击的同步调用栈内聚焦真实输入框；不要把首次 `focus()` 放进 `requestAnimationFrame`、Promise 或定时器，否则 iOS/WebView 会因失去用户手势而拒绝弹出软键盘。常规局换局或重开会再次回到待开始。专项按钮本身就是开局手势。上报拼写弹窗打开时不处理游戏键位。PK 由服务端倒计时自动开局，无法依赖程序化聚焦强行拉起 iOS 键盘，因此比赛界面必须保留用户可直接点击的软键盘入口。

## 2. 一局游戏的数据流

```text
选择路线
  ↓
符合发榜条件的常规局请求一次性排位局，失败时降级为普通练习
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

符合条件的常规局开局会创建排位局，结算不会自动上传。输入轨迹只在用户点击发榜后提交。这个区别是明确的产品决定。计时起点是玩家显式开始，不是进入游戏页的瞬间。

如果创建排位局或提交失败，游戏和本地成绩不受影响。只有成功提交并通过服务端验证的成绩会进入公开榜单。

1:1 PK 使用另一条不涉及排行榜的数据流：

```text
房主创建 6 位配对码 → 加入者用配对码进入
  ↓
双方准备 → sidecar 下发同一 matchId 和 3 秒倒计时
  ↓
TypingGame 自动开局 → 每名玩家最多 5 Hz 上报进度快照
  ↓
sidecar 只把最新进度转发给对手
  ↓
MetroMap 将站点索引和目标输入比例换算为旅程坐标，以 rAF 平滑幽灵车；离开安全视口后显示方向和站距
  ↓
双方提交客户端娱乐局结算 → sidecar 按 score / accuracy / stations 判胜负
  ↓
两端收到同一 match_result；不写 SQLite、不触碰排行榜
```

## 3. 代码模块地图

| 模块 | 维护内容 |
| --- | --- |
| Home page 与 `HomeCanvas` | 首页状态、城市切换、地图背景和通关线路点亮 |
| Play page | 玩法准备（含冒险通关 ✦）、排位局创建、昵称弹窗、发榜和成功后的排行榜跳转 |
| PK page、`pk-client` 与 `pk-types` | 配对大厅（快速匹配 + 好友对战双入口）、排队/准备倒计时、WebSocket 客户端、共享协议、同步倒计时、对手进度和娱乐局结算 |
| `TypingGame` | 游戏状态机、`gameStarted` 门闩、输入采集、地图联动、统计与结算、站牌旁拼写上报入口；PK 可用服务端开始键自动开局并以 5 Hz 输出进度、接收对手快照 |
| `SpellingReportDialog` | 拼写反馈弹窗（portal 到 `document.body`），建议写法必填 |
| `MetroMap`、`map-path` 与 `map-scene-loader` | 游玩地图相机、真实轨道/直线降级、列车沿线采样（与当前输入站对齐）、PK 幽灵车平滑和离屏提示、单城场景按需加载、城市语境图层和屏幕标签 |
| `typing-engine` | 全拼/粤拼/英文/双拼/汉字目标串生成（含装饰标点剥离）、按键匹配、退格、汉字上屏和基础统计 |
| `input-method` | 输入方式列表、名称、香港粤拼/伦敦英文可用性判断与跨城安全回退 |
| `shuangpin` | 六套双拼映射与方案名称 |
| `storage` | localStorage 设置、解锁、`recordPlayResult` / `getClearedLineIds` 通关和本地成绩 |
| `TransferPlanner`、`transfer-route` | 选站、最少换乘规划和行程分段 |
| `RideReview`、`ride-review` | 逐站速度、错误热点、个人纪录和专项站序 |
| `metro-data` 与城市 JSON | 城市、线路、站序、坐标、线路色和拼音数据 |
| leaderboard client/types | 前端 API 客户端、共享请求和响应类型、规则版本 |
| leaderboard server | Hono 路由、匿名身份、限流、榜单查询和写入、拼写上报、AI 榜认领 |
| `server/pk` | WebSocket Origin 校验、1:1 内存房间、准备/倒计时/进度/结算、TTL、限流和连接上限 |
| `server/pk/usage-store` | 将近似独立玩家、进入房间、建房、配对、开局和完赛聚合到现有 SQLite；不保存原始 IP、昵称、成绩或输入内容 |
| leaderboard scoring | 服务端重放输入轨迹、路线校验、计分和异常成绩检测（WPM > 600 改道 AI 榜） |
| leaderboard database | SQLite 初始化、索引和兼容性迁移 |

Next.js 使用 `output: "export"`。新增需要服务端运行时的功能时，不要创建依赖 Next.js server 的 Route Handler；应评估是否加入现有 sidecar API。

### 城市数据与拼音

城市线路数据来自 `src/data` 中的城市 JSON。每条线路包含稳定的线路 ID、可选短徽标、展示名、官方色和有序站点；中国城市站点包含中文名、连写拼音、分音节全拼及地图坐标，香港另有免声调连写粤拼与带声调分音节粤拼。伦敦保留 TfL 正式英文名，并预存等价的无标点搜索目标。换乘信息按权威源中的官方线路归属生成。

#### 数据权威来源（2026-07-16 起）

| 层 | 权威源 | 说明 |
| --- | --- | --- |
| 站名、站序、是否开通 | **高德地铁图** `map.amap.com/service/subway` | 开通站 `su != "0"`；日常校准不自动加线，新城市显式用 `--bootstrap` 初始化 |
| 伦敦站名、站序、线路 | **TfL Unified API** `api.tfl.gov.uk` | `Line/Mode/tube` 与每线 `Route/Sequence`；11 条官方线路拆成 33 条完整可玩分支路径 |
| 轨道几何、站坐标校准 | **OpenStreetMap**（Overpass 缓存） | 场景曲线与 `correct_map_station_outliers` 吸点 |
| 拼音多音字 | `data/pinyin_overrides.py` | 覆盖 pypinyin 默认读音 |
| 香港粤拼 | `data/hongkong_jyutping.py` | CanCLID/to-jyutping 生成后按香港语言学学会词表复核的 97 站显式映射；刷新高德数据时自动附加，缺站会直接失败 |

交叉验证与批量对齐脚本：`data/align_metro_to_amap.py`（需 anaconda 的 pypinyin + zhconv）。高德是**展示名与站序**的验收基准；OSM 是**几何**基准。二者站名不一致时优先跟高德，再靠 OSM 名匹配吸坐标。

粤拼库只参与离线制表，不进入前端依赖。浏览器直接读取城市 JSON 中的短字符串，不增加运行时第三方请求、地图请求或转写计算。手工更新香港站名后可运行 `python3 data/hongkong_jyutping.py` 重附字段；正常使用 `align_metro_to_amap.py` 时会自动执行同一校验。

每座城市在数据目录中另有 `{city}-map-scene.json` canonical 场景：它把 OpenStreetMap 轨道 way、水系、主要道路和少量城市地标预处理为与该城站点数据相同的正北朝上坐标。生成器把它们发布为 `public/map-scenes/{city}.{sha256前12位}.json` 及 `.json.gz` 确定性压缩副本，并把 URL、完整 SHA-256 和尺寸写入数据目录中的 `map-scene-manifest.json`。准备页 mount 后只预加载当前城市；开局不等待地图，而是快照已经完成的场景。慢请求若在开局时仍未完成，本局保持降级而不会中途热切换；网络失败或文件异常会在当前页面模块生命周期内缓存为失败，刷新页面后才重新请求。`MetroMap` 自动回退到城市 JSON 内嵌曲线，再回退到相邻站点直线，不阻断游戏。这些请求始终命中本站 Caddy 静态文件，不会在运行时请求 OSM 或占用排行榜 sidecar。高德、TfL 和 Overpass 只参与离线生成，线上静态前端不加载第三方地图 SDK、瓦片或 API key。中国大陆及香港十六城保持 `fallbacks === 0`；伦敦 888 个站段中有 4 个 Metropolitan 共线站段因 OSM route relation 不连通而使用安全直线回退（0.45%），仍须满足逐线比例与全城 5% 硬门禁。

生成器会先用线路站名重合度排除邻城同号线路和站台边线，再在并行上下行轨道的邻近候选中选择合理最短路径；命名站吸轨阈值按该线路典型站距在 220–320 坐标单位内自适应，兼容石家庄这类范围紧凑、相同米制误差被放大的线网。每段 OSM 曲线只用旋转与等比缩放校准端点，不对路径中段做剪切变形，因此也能兼容上海少量沿线插值坐标。列车和“开往”标签使用屏幕像素尺寸，不随手机 SVG 视口缩小；标签固定跟随列车并展示当前输入站名，用户只看地图也能继续输入。

**列车位置与站牌语义对齐**（`MetroMap` 旅程坐标）：站牌文案是「开往 · 当前输入站」。设 `currIdx` 为当前目标站下标、`progress` 为该站输入进度（0–1）：

- 打第 0 站时：`journey = 0`，列车停在起点，打完才出发；
- 打第 `k`（k≥1）站时：`journey = (k - 1) + progress`，列车在段 `(k-1)→k` 上驶向第 k 站；
- 无 OSM 曲线时同样在「上站 → 当前站」直线上插值，而不是「当前站 → 下一站」。

旧公式 `journey = currIdx + progress` 会让车提前开向下一站，和「开往」文案错一站；不要改回。输入进度按字符离散变化，视觉进度则在每帧平滑逼近；列车始终使用视觉进度在轨道上的采样点。正常顺序到站使用连续巡航镜头：列车锚点固定，缩放参考前方三段线路，连续输入期间锁定，停顿一秒后才允许以 10% 死区和低速缓动重新取景，单次调整不超过 20%；只有跨站跳转或重开较远进度才触发明显对焦。顶部以“下一站”说明后续目标；地图输入标签的优先级高于地标，同位置别名不渲染，剩余标签在每帧屏幕坐标中检测碰撞并自动隐藏低优先级项。长路线末段应保持流畅：地图绘制与相机更新走 rAF，避免随每次按键触发整树 React 重渲染导致掉帧。

城市列表还需要在 `metro-data` 的城市映射和 `CITY_ORDER` 中登记；四类城市静态路由都从 `CITY_ORDER` 生成。只增加 JSON 而不登记，页面不会生成该城市。

首页不会修改城市 JSON 中供游戏地图使用的真实坐标。`HomeCanvas` 对所有城市都直接使用站点原始 `x/y`，并把线网与当前城市边界统一等比缩放、居中放入画布。深圳沿用手工校准的 OSM 边界；其他十六座城市读取 `city-boundaries.json` 中经过简化和居中的行政边界，其中伦敦边界来自 OSM Nominatim 的 Greater London。边界只服务首页背景，不参与游戏路线计算。所有线路默认使用灰色，只有 `recordPlayResult` 记录的常规整线通关结果才叠加官方色。准备页读取相同的城市线路键，展示金色 ✦ 与已打卡线路数；通关只存浏览器 localStorage，不上传服务端。

`data` 目录中的 Python 脚本是离线数据工具，不参与网站运行：

- `generate_city_metro.py` 可从 OpenStreetMap Overpass 生成北京、上海、广州、成都、西安、重庆、南京、杭州、长沙和青岛数据；新城市通过运营线路白名单排除建设中线路、邻近城市线路和跨线快车，并把重庆支线拆成独立可玩路径；
- `generate_london_metro.py --refresh` 从 TfL Unified API 读取当前 Underground 线路与有序分支，生成 11 条官方线路对应的 33 条稳定可玩路径、272 个正式英文站名和北向坐标；响应缓存于未提交的 `data/.tfl-cache`，可用 `TFL_APP_KEY` 提供 API key；
- `align_metro_to_amap.py` 用高德地铁图 JSON（`map.amap.com/service/subway`）对齐 16 城开通站（`su != "0"`）。香港运行时城市 ID 为 `hongkong`，高德源文件 key 为 `xianggang`；默认只刷新已有可玩线路的站名/站序；新城市用 `--city <city> --bootstrap` 直接从高德初始化，产品明确扩线时才加 `--add-missing`。脚本仍排除磁浮/城际/邻城系统及已登记的 OSM 几何不足线路。需要 anaconda/pypinyin + zhconv：`/Users/jimmymacmini/anaconda3/bin/python data/align_metro_to_amap.py`；
- `onboard_amap_city.py --city <city>` 是新增城市的推荐可续跑入口：高德初始化或校验站名/站序 → 目标城市边界 → OSM 几何场景 → 全量场景打包和校验。它不会调用旧 OSM 站点数据流程；`--dry-run` 只检查登记项，失败后直接重跑会复用已经写入的高德 JSON 和 `.cache/osm`；
- **站名对齐后的推荐流水线**：`align_metro_to_amap.py`（计划扩线才加 `--add-missing`）→ 对各城 `correct_map_station_outliers.py --threshold 5` → `generate_city_map_scenes.py --all` → 若某线 `too many straight fallbacks` 则修 OSM 匹配或暂不收录 → `npm run test:maps` 与 `--all --validate-only`。目标是 `fallbacks=0`；
- `build_cities_from_osm_nodes.py` 用静态站序和预先下载的 OSM 节点生成北京、上海和广州数据；
- `generate_city_boundaries.py` 从公开行政区 GeoJSON 生成除深圳外的首页边界，保持北向和边界纵横比，再围绕各城市现有线网居中；中国城市使用 DataV adcode，伦敦使用 OSM Nominatim Greater London；`--city` 只更新目标城市并保留其他边界；
- `generate_city_map_scenes.py --all --refresh` 从 Overpass 拉取 17 城运营线路的轨道 way 和每城精选水系/主干路，拟合到现有站点坐标并生成 `{city}-map-scene.json`；同时写出带内容哈希的 `public/map-scenes` 资源、预压缩 gzip 与 `map-scene-manifest.json`。香港 OSM 使用繁体站名，生成时通过 zhconv 转成高德简体站名后匹配；伦敦把 OSM 官方线路关系映射到 TfL 完整分支路径。可重复使用 `--city` 只生成一个批次，不加 `--refresh` 时复用 `.cache/osm`，`--all --validate-only` 可在无网络和无缓存时检查已提交场景与发布产物一致。首次联网会把成功的 Overpass 镜像记到 `.cache/osm/overpass-preferred.txt`，后续优先复用，并以默认 60 秒客户端超时顺序切换镜像；可用 `OSM_OVERPASS_ENDPOINT` / `OSM_OVERPASS_TIMEOUT` 临时覆盖，不要并发重复请求公共实例。生成和校验都会以最终 compact UTF-8 payload 执行每城 gzip 不超过 60 KiB 的硬门禁；其他质量校验包括正北朝上、逐线路回退比例、路径中段边界和绕行长度、投影残差、上下文与地标，并在 `quality` 中保留 relation ID、异常投影站点和安全降级统计；`generate_chengdu_map_scene.py` 保留为成都兼容入口；
- `correct_map_station_outliers.py --city shanghai --threshold 120` 在审查过旧插值坐标后使用：它复用已过滤的 relation 和本地 OSM 缓存，迭代校正超过阈值的站点，并在写入前支持 `--dry-run`。高德对齐后若出现「多站同一坐标」或场景 straight fallback，优先用较低阈值（如 `5`）全城校正再重生成场景；
- 中国大陆及香港 16 城的展示站名和站序以高德开通图验收；伦敦以 TfL Unified API 验收；运行时 OSM 场景共用上述生成器；
- `pinyin_overrides.py` 是多音字和特殊地名读音的权威覆盖表。

### 地图场景维护流程

地图场景是“离线生成、构建期校验、运行时静态读取”的资产，不是发布时临时从 OSM 拉取的数据。正常发布只验证仓库中已经提交的 17 城 canonical 场景、版本化 JSON、确定性 gzip 和 manifest；因此 Overpass 不可用不会拖慢或阻断线上发布。

更新单城场景时按以下顺序操作：

1. 使用 `--city <city>` 重新生成目标城市；默认优先复用本地 OSM 缓存，只有缓存缺失时才联网。
2. 只有明确需要刷新 OSM 源数据时才加 `--refresh`。可重复传入 `--city` 生成一个小批次；不要为了单城改动无差别刷新 17 城。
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

中国大陆及香港新增城市只保留以下流程，禁止用旧的 `generate_city_metro.py` / OSM 站点流程创建主数据；国际城市必须像伦敦一样先确定运营方公开 API 和独立主数据生成器：

1. 登记 `AMAP_CITIES` + `AMAP_CITY_NAMES`、`CITY_ADCODES`、`CITY_SCENE_CONFIG`，并在 `metro-data.ts` 的 import / `cityMap` / `CITY_ORDER` 注册城市；这些是需要人工审查的城市名、范围、水路和地标配置。
2. 先运行 `onboard_amap_city.py --city <city> --dry-run` 查漏，再去掉 `--dry-run` 一次完成高德开通站初始化、边界、OSM 几何场景、资源打包和校验。OSM 只补几何与城市语境；中断后直接重跑。
3. 审查线路范围、`fallbacks`、拼音和 diff，更新下方城市口径表，再运行 `npm run test:maps` 与 `npm run build`。静态路由和部署检查不再维护手写城市数量。

#### 十八城数据口径（截至 2026-08-19）

中国大陆及香港、台湾站名/站序以高德开通图为准，伦敦以 TfL 为准。表中已标明的机场线、支线或邻城系统属于有意暂缓；日常对齐不会自动把它们加回。权威源出现新开通线路时，须先做产品范围和 OSM 几何验收。

| 城市 | 可玩线路 | 唯一站 | 要点（相对高德开通图） |
| --- | ---: | ---: | --- |
| 香港 | 12 | 97 | 高德 10 个线路系统；东铁落马洲/罗湖、将军澳康城/宝琳各拆为两条可玩路径；含机场快线，不含轻铁；首页首位与新访客默认城市 |
| 伦敦 | 33 | 272 | TfL 11 条 Underground 官方线路按完整分支路径拆成 33 条可玩路线；正式英文站名，首页第二位并固定英文输入；不含 Overground、DLR、Elizabeth line |
| 深圳 | 17 | 351 | 与高德运营线一致；不含坪山云巴 |
| 北京 | 23 | 387 | **新增** 3/11/12/18/19；含昌平/大兴/房山/亦庄；不含八角游乐园（`su=0`）；暂不含机场线/S1/西郊/燕房（OSM 几何匹配不足） |
| 上海 | 18 | 392 | **新增** 14/15；站名跟高德；不含磁浮/浦江线/市域机场线；5 号线奉贤支线因 OSM 贴轨不足暂缓 |
| 广州 | 20 | 305 | **新增** 9/10/12/22；3 与 3b 分拆；不含佛山独立线、知识城支线与 12 号线另一段（OSM 不足） |
| 成都 | 16 | 350 | 与高德主体一致；不含 S3 资阳线 |
| 西安 | 12 | 247 | 与高德一致 |
| 重庆 | 15 | 271 | 与高德一致（支线独立可玩） |
| 南京 | 14 | 249 | 与高德一致（含 S 线） |
| 杭州 | 12 | 253 | 1–10/16/19；不含绍兴 1 号线、杭海城际 |
| 长沙 | 6 | 140 | 1–6；不含磁浮 S2 |
| 青岛 | 8 | 172 | 与高德一致 |
| 武汉 | 13 | 289 | **新增 12 号线**（23 站）；1–8/11/16/19/21 |
| 济南 | 7 | 113 | 高德 1/2/3/4/6/8/济阳线；不含云巴 1 号线；站点主数据由 `--bootstrap` 直接生成 |
| 石家庄 | 3 | 60 | 高德开通图 1/2/3 号线；在建 5/6 号线未纳入当前开通线路；站点主数据由一键高德接入流程生成 |
| 福州 | 6 | 105 | 高德开通图 1/2/4/5/6 号线及滨海快线（F1）；滨海快线当前为福州火车站—文岭 13 站；OSM 六线真实轨道共 113 站段、无直线回退 |
| 台北 | 10 | 137 | 高德开通图文湖线(BR)、淡水信义线(R/含新北投)、松山新店线(G/含小碧潭)、中和新芦线(O/回龙与芦洲分支)、板南线(BL)、环状线(Y)及桃园机场捷运(A)普通车；不含猫空缆车与轻轨；OSM 真实轨道共 162 站段、无直线回退 |

后续线路开通或高德改名时：

1. 跑 `align_metro_to_amap.py`（或 `--city`）校准已有线路；计划扩线时审查 `AMAP_AUTO_ADD_EXCLUSIONS` 后显式加 `--add-missing`；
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
| `subway-typing:pk-nickname` | 最近一次使用的 PK 昵称；不代表账号或可恢复身份 |

`subway-typing:unlocked` 的 v2 数据按城市保存 `cities`，按 `city:lineId` 保存 `lines`。有完站的单机结算累计一次完成，同时更新速度和准确率各自的最佳值。常规单线局还计入线路档案，整线完成时点亮线路。跨线与专项只计入城市档案，跳过排位流程。单局明细保留最近 200 条，累计值独立保存。旧版解锁、历史和最高分在下次写入时一起迁移。缺少城市的旧成绩只保留历史，避免跨城归错线路。选线页的「清空本地记录」经确认后仅删除这个 key。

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
跨城总榜：live ruleset + mode + input method + arena，跨 city（限时再跨 line）
```

环线和冒险绝不能混榜。冒险榜不按线路拆分，比较同一城市内不同连续路线的旅程分。双拼的六个方案共用 `shuangpin` 榜，但条目保留具体方案用于展示。跨城总榜是现有个人最佳的读时视图，不另写 `board_key`，不签发新的排位局；查询 `city=all`。

每个榜单同时维护：

- 上海时区 ISO 周对应的本周榜；
- 不过期的历史榜；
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
| 全拼 | 所有站名无空格规范全拼目标串的字符数 | 100 | 300 |
| 粤拼（香港） | 所有站名免声调粤拼目标串的字符数 | 100 | 300 |
| 英文（伦敦） | 所有规范英文目标串字符数，包含单词间必输空格，不含其他标点 | 100 | 300 |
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

- `key`：全拼、粤拼、英文或双拼按键；只有英文规范空格记录为 `value: " "`；
- `commit`：系统 IME 上屏内容；
- `backspace`：退格。

服务端使用排位局创建时冻结的城市、线路、路线、输入方式、双拼方案和规则版本进行重放。冒险路线必须是同一线路上连续、方向一致的站点，而且只有完成整段已签发路线才能提交。环线局在 60 秒结束前不能提前提交，完整打完线路除外。

单局最多 5,000 个事件。环线输入窗口为 60 秒并允许少量调度余量；冒险输入最长 40 分钟，排位局 45 分钟过期。环线排位局 5 分钟过期。

人榜提交若服务端重放 WPM **> 600**，会标 `impossible_speed` 并自动改道进入 AI 榜（不再丢弃成绩）。不足 1 秒内完成至少 20 个正确键的成绩会进入 `quarantined`，不会公开显示。AI 榜成绩仅当 WPM **≤ 600** 时允许玩家主动「认领回人榜」。每次创建排位局都签发 PoW challenge，因为玩家到结算页才选择赛道；只有最终进入 AI 榜时校验，不能按开局的 `arena` 决定是否签发。提交接口要求幂等键；同一排位局和同一幂等键重复请求会返回第一次结果。

### 拼写反馈（拼音纠错）

游戏页顶部模式标签下方提供唯一的「拼写有误？」入口；弹窗经 portal 挂到 `document.body`。用户可上报当前站的 `jyutping` / `fullPinyin` / `pinyin` / `name` / `other` 问题；**建议写法必填**。粤拼建议必须是空格分音节且每节带 1–6 声调数字。接口为 `POST /api/leaderboard/v1/spelling-reports`，写入 SQLite 表 `spelling_reports`（status=`open`）。不公开列表、不自动改生产数据。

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
| `leaderboard_entries` | 本周与历史的个人最佳（含人榜 / AI 榜分流字段，以及供跨城总榜查询的 arena/mode/city/line/method/ruleset 列） |
| `leaderboard_migrations` | 一次性榜单回填的幂等标记与统计 |
| `spelling_reports` | 用户上报的站名/拼音纠错建议（open / accepted / rejected） |

数据库启用外键、5 秒 busy timeout、WAL 和 `synchronous=NORMAL`。启动时会创建表并执行向后兼容的轻量迁移。

API 基址为 `/api/leaderboard/v1`，主要端点：

| 方法 | 端点 | 用途 |
| --- | --- | --- |
| GET | `/health` | 健康状态和规则版本 |
| POST | `/runs` | 创建一次性排位局并按需签发匿名车票 |
| POST | `/runs/{runId}/finish` | 重放输入轨迹并写入个人最佳（超速可改道 AI 榜） |
| GET | `/entries` | 查询一个榜单；`city=all` 为跨城总榜 |
| GET | `/me` | 获取当前匿名身份 |
| PATCH | `/me` | 修改昵称 |
| POST | `/me/claim-human` | 将本人 AI 榜成绩认领回人榜（仅 WPM ≤ 600） |
| POST | `/spelling-reports` | 提交站名/拼音拼写反馈 |

详细字段、状态码和错误结构以 [OpenAPI 契约](leaderboard-openapi.yaml)为准。

默认限流：同一匿名身份与每日 IP 哈希每分钟最多创建 20 局，每小时最多完成 90 局。应用不存储原始 IP。

### 1:1 PK WebSocket

PK 基址为 `/api/pk/v1`：

| 类型 | 端点 | 用途 |
| --- | --- | --- |
| GET | `/health` | 当前房间、连接、对局数和硬上限 |
| GET | `/stats` | 当前在线玩家，以及今日、近 7 天和累计的联机使用量 |
| WebSocket | `/ws` | 创建/加入房间、准备、进度转发、结算和离开 |

浏览器握手必须带允许列表中的 `Origin`。配对码采用去掉易混字符的 6 位字母数字串；分享 URL 用 `?code=` 带入配对码，真正的加入动作仍通过 WebSocket 消息完成。`room_created.expiresInMs` 把服务端实际等待 TTL 传给房主，客户端据此显示倒计时，不另写一份时长常量。快速匹配使用 `join_queue` / `cancel_queue` 进入或离开全拼公共队列，服务端以下发 `queue_joined` / `queue_status` / `match_found` / `match_cancelled` 驱动排队、20 秒准备确认和守约重排；随机路线由服务端从 16 个支持全拼的城市合格线路（全线无空格全拼目标字符 ≥219）中先随机城市再随机线路，伦敦英文线路不进入该池，客户端不能提交路线。219 的门槛让福州 1 号线进入候选池，同时仍排除明显过短的 60 秒线路。好友房可创建伦敦英文局。单次排队 2 分钟过期，匹配成功后 20 秒内双方须准备。sidecar 对单帧限制 4 KiB、关闭压缩、使用 ping/pong 清理半开连接；初始硬上限为 100 房间 / 200 连接 / 100 排队。等待房间 10 分钟过期，比赛结束后 2 分钟回收。所有房间和队列均在单个 Node 进程内存中，服务重启会中断现有对局。

PK 结算不信任客户端 `score`：sidecar 按 `round(wpm × (accuracy/100)²)` 重算，并拒绝进度回退和不可能的瞬时跨站（约 2 站/秒以上）。这些规则只拦截低成本伪造，不提供排位级可信度。

`/stats` 的 `live` 额外包含 `queuedPlayers` 与 `matchedReadyRooms`；`live.activePlayers` 是当前已经创建或加入房间的连接数。历史统计按北京时间自然日聚合到 `pk_usage_daily`，快速匹配的排队、取消、超时、匹配、准备超时、开局、完赛与等待时长固定桶（≤5s/6–15s/16–30s/31–60s/61–120s）聚合到 `pk_quick_usage_daily`，成功建房、成功加入和进入快速匹配队列时用现有 HMAC IP 标识更新 `pk_usage_players` / `pk_usage_daily_players`，因此 `uniquePlayers` 是近似值：同一 NAT 下的多人可能合并。接口不返回也不存储原始 IP。

客户端消息和服务端事件的共享类型在 `src/lib/pk-types.ts`；服务端不信任消息形状，`server/pk/protocol.ts` 会重新校验昵称、线路配置、进度和结算范围。PK 是娱乐局，结算数据不具备排行榜可信度；如未来需要 PK 上榜，必须另做输入事件保存与服务端重放。

## 7. 本地开发与验证

### 推荐启动方式

```bash
npm install
npm run dev:all
```

`dev:all` 同时启动 Next.js 和 sidecar，并把排行榜 HTTP 与 PK WebSocket 指向本地 `4320` 端口。排行榜和 PK 聚合统计默认写到 `.data/leaderboard.sqlite`；PK 房间与成绩只在内存中。

可用环境变量：

| 变量 | 用途 | 默认值 |
| --- | --- | --- |
| `NEXT_PUBLIC_LEADERBOARD_API_URL` | 浏览器端 API 基址 | `/api/leaderboard/v1` |
| `NEXT_PUBLIC_PK_WS_URL` | 浏览器端 PK WebSocket 地址 | 生产同域 `/api/pk/v1/ws`；localhost 自动使用 `:4320` |
| `LEADERBOARD_PORT` | API 监听端口 | `4320` |
| `LEADERBOARD_DB` | SQLite 文件 | `.data/leaderboard.sqlite` |
| `LEADERBOARD_IP_HASH_SECRET` | IP 限流 HMAC 密钥 | 仅适合本地开发的固定值 |
| `LEADERBOARD_ALLOWED_ORIGINS` | 逗号分隔的 CORS 来源 | 本地地址和生产域名 |

### 练习功能验收

运行 `npm run build` 和 `npm run build:leaderboard` 后，使用提供 Playwright 和 Chromium 的本地测试环境。在一个终端启动临时 sidecar，另一个终端执行验收脚本。

```bash
LEADERBOARD_DB="$(mktemp -d)/practice.sqlite" LEADERBOARD_PORT=47329 LEADERBOARD_ALLOWED_ORIGINS=http://127.0.0.1:47328 node dist-leaderboard/index.cjs
```

```bash
node scripts/upgrade-v2-check.mjs
```

脚本在本机 47328 端口托管 `out/`，仅向本机 47329 端口转发 API 请求，隔离第三方字体与统计。它验证深圳跨线、专项加练、刷新和清空档案、石家庄整线及限时挑战发榜入口。默认覆盖 `docs/screenshots/upgrade-v2/` 中的验收图，可设置 `SCREENSHOT_DIR` 指定临时目录。测试环境提供 `axe-core` 时设置 `CHECK_CONTRAST=1`，同时检查对比度、按钮名称和表单标签。

### 修改后的最低验证

```bash
npm test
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

PK 变更至少要覆盖：

- 创建、加入、双方准备与统一 `matchId`；
- 对手进度转发、重复序号忽略和每秒 5 次上限；
- 两端收到完全相同的 `match_result`；
- 无效线路、房间过期、断线清理和连接上限；
- 真实 WebSocket upgrade、Origin 拒绝和 `/api/pk/v1/health`；
- 两个独立浏览器页面完成一局后房间和连接数回到 0。

地铁数据 / 地图场景变更至少要覆盖：

- 17 城 manifest 与 `public/map-scenes/{city}.{hash12}.json(.gz)` 一一对应；
- 站段数 = Σ(站数−1)、gzip ≤ 60 KiB，回退段满足逐线和全城比例门禁；中国大陆及香港十六城保持 `fallbacks === 0`，伦敦当前仅允许文档化的 4 个 Metropolitan 回退段；
- 抽样：准备页站序、开局「开始 / Space」可见、进局后请求**当前** hash 场景 200；
- 高德改名站的拼音与换乘合并是否正确。

本地手测应使用 `localhost`。不要自动化用户的主 Chrome profile。

## 8. 生产部署与运维

生产架构：

```text
typing.lemonation.cloud
├── Caddy file_server → 静态前端
└── Caddy reverse_proxy
      ├── /api/leaderboard/v1/*
      └── /api/pk/v1/*（发布 PK 时新增，自动 WebSocket upgrade）
      → 127.0.0.1:4320
      → subway-typing-leaderboard.service
      ├── 排行榜 → SQLite 持久化目录
      └── PK → 进程内存
```

PK 发布必须在 ops-hub 的正式 Caddy 资产中保留 `/api/pk/v1/*` 到同一 sidecar 的反向代理和 `stream_close_delay 5m`，再走唯一发布脚本；不要直接在生产机手改。运行包必须从 `server/leaderboard/runtime-package.json` 安装 `ws`。发布后除既有检查外，要验证 HTTPS 健康/统计接口、`wss://typing.lemonation.cloud/api/pk/v1/ws` 握手、双设备配对和 Caddy reload 后的新连接。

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
5. 安装 `better-sqlite3` 原生运行依赖和 `ws` WebSocket 运行依赖；
6. 安装并重启 systemd 服务，随后执行 `integrity_check`、检查冒险 r2 迁移标记并打印冒险 r1/r2 条目总数供人工核对；
7. 安装 Caddy 托管片段并验证配置；
8. 检查首页、排行榜页、健康接口、地图 gzip/immutable 响应和服务状态。

发布后建议再人工冒烟（脚本已覆盖部分）：

```bash
# 新场景 hash 必须 200（以 manifest 为准）
MAP_PATH=$(node -e 'const m=require("./src/data/map-scene-manifest.json"); process.stdout.write(m.scenes.guangzhou.url)')
curl -sS -o /dev/null -w "%{http_code}\n" \
  "https://typing.lemonation.cloud${MAP_PATH}"
# 健康与规则版本
curl -sS "https://typing.lemonation.cloud/api/leaderboard/v1/health"
# 联机实时人数与历史使用量
curl -sS "https://typing.lemonation.cloud/api/pk/v1/stats" | jq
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
- 1:1 PK 是单进程娱乐局：没有断线续局、服务端重放、持久化、技能分匹配或多实例同步，服务重启会结束现有房间和排队。
- 清除 Cookie 会丢失排行榜身份；清除 localStorage 会丢失本地解锁和历史成绩。
- 汉字模式依赖设备的系统 IME。
- 17 城均启用离线生成、构建期校验的 OSM 真实轨道曲线和城市语境图层；运行时不请求 OSM、TfL 或其他第三方地图服务，场景异常时仍保留逐段安全降级。
- 场景按城市独立请求，内容哈希文件由 Caddy 以一年 immutable 缓存和预压缩 gzip 直接返回；当前 manifest 引用的地图不会清理，未引用文件按服务器 mtime 超过 370 天后清理。
- 首页所有城市都带行政区背景；跨市运营线路可能自然延伸到当前城市边界之外。
- 音效默认关闭。

新增功能前先判断它属于纯静态前端、本地浏览器状态还是动态 sidecar。排行榜相关需求优先保持无需登录、主动提交、服务端核验和模式隔离这四个产品原则。
