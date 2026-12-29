# subway-typing · 地铁打字

[![Live](https://img.shields.io/badge/live-typing.lemonation.cloud-e8742c)](https://typing.lemonation.cloud) [![License: MIT](https://img.shields.io/badge/license-MIT-lightgrey)](LICENSE)

[![地铁打字](.github/assets/screenshot.jpg)](https://typing.lemonation.cloud)

地铁站名打字游戏，参考 densyatyping 的地图跟随体验。玩家可以使用全拼、双拼、香港粤拼、伦敦英文或系统 IME 输入汉字，在真实地铁线路上逐站练习，并把完成的成绩主动发到匿名排行榜。

- 线上站点：[typing.lemonation.cloud](https://typing.lemonation.cloud/)
- 当前状态：前端、排行榜 API、1:1 配对码与快速匹配 PK、持久化联机统计均已上线
- 维护入口：[项目维护指南](docs/MAINTAINER_GUIDE.md)
- API 契约：[排行榜 OpenAPI](docs/leaderboard-openapi.yaml)
- 规则说明：[当前输入与榜单版本决策](.gsd/DECISIONS.md)、[冒险榜 r2 旅程分与历史回填](tasks/adventure-leaderboard-v2/README.md)

## 当前功能

| 范围 | 已实现 |
| --- | --- |
| 城市 | 香港、台北、伦敦、深圳、北京、上海、广州、成都、西安、重庆、南京、杭州、长沙、青岛、武汉、济南、石家庄、福州；香港、台北、伦敦分别位于首页第一、第二、第三位（香港与台北采用沉浸式官方繁体站名） |
| 站名数据 | 香港、台北和十六座中国大陆城市以高德地铁图验收开通站；伦敦的 11 条 Underground 官方线路、33 条完整分支路径和 272 站来自 TfL Unified API；轨道几何来自 OSM；详见[维护指南](docs/MAINTAINER_GUIDE.md) |
| 输入方式 | 全拼、汉字、香港限定的香港语言学学会粤拼（免声调输入）、伦敦限定英文，以及六套双拼方案：小鹤、自然码、搜狗、微软、拼音加加、智能 ABC；主动选中香港时优先粤拼，选中伦敦时固定英文，离开对应城市会安全回退 |
| 移动端输入 | iOS、Android、触屏平板及常见内置浏览器均使用真实文本输入框；点击单机「开始」会在同一用户手势内拉起软键盘，误判设备类型时也不会用 `inputmode=none` 禁止键盘；自动开局的 PK 保留「轻点打开键盘」入口；软键盘弹起导致矮视口（或横屏）时自动进入紧凑对战态——顶部票卡收起、对手与计时合并为一条、站牌去掉色带瘦身，把中部让给双车竞速地图，键盘收起即恢复完整布局 |
| 游戏模式 | 首页以三个同级入口展示自由模式（adventure）、60 秒限时挑战（loop）和联机对战；两种单机模式都在选线页同时选择城市与线路，进入对局后须点「开始」或按 Space 才计时 |
| 1:1 联机 PK | 支持快速匹配和好友对战两个同级入口。快速匹配不输入配对码：进入全拼公共队列，服务端原子配对两名玩家并从 17 个支持全拼的城市随机合格线路（全线目标字符 ≥219；伦敦不进入该池），双方在 20 秒内确认准备后进入对局；一方未准备或断线时守约玩家自动回到队首重排。好友对战保留邀请码流程并支持伦敦英文局：创建房间时同时选择城市与线路；复制邀请会写入「【地铁打字】1 对 1 PK 邀请 + 可点击直达 URL」的短文案，配对码以 `?code=` 带入链接，以按钮状态和通知浮层确认复制成功，打开链接自动填码；房主可实时看到配对码的 10 分钟有效期倒计时；支持双方准备、3 秒同步倒计时、地图双车竞速、离屏方位提示，以及突出胜负与双方成绩对照的统一结算；娱乐局不写排行榜 |
| 联机统计 | `/api/pk/v1/stats` 提供当前连接/在线玩家/房间/比赛/排队人数，以及今日、近 7 天和累计的近似独立玩家、建房、配对、开局与完赛数量；快速匹配的排队、取消、超时、匹配、开局、完赛和等待时长桶单独聚合。聚合数据写入现有 SQLite，不保存原始 IP、昵称、成绩或输入内容 |
| 地图反馈 | 按当前站段自适应缩放与跟随、列车动画（位置对齐「开往 · 当前输入站」）、到站反馈、通关线路点亮（首页官方色 + 自由模式准备页金色 ✦）、日夜主题；18 城游玩地图为正北朝上的 OSM 真实轨道、水系/主干路与地标，并经过逐段回退比例和 60 KiB gzip 门禁；场景按城预加载，失败时可降级到内嵌曲线或直线 |
| 跨线换乘 | 在「自由模式 → 跨线换乘」按站名或拼音选择起终点。先选换乘最少的路线，再选站数最少的路线。换乘站只打一次，地图按各段线路切换 |
| 行车复盘 | 单机结算展示逐站速度、最快和最慢站、易错键、声韵母与站名。有错站或明显慢站时点「专练易错站」立即开始最多 5 站的短程练习 |
| 本地档案 | 选线时可看线路打卡、最佳速度、最高准确率、完成次数和累计站数。自由模式选线页可清空本机所有城市的练习记录，保留设置 |
| 排行榜 | 匿名、无需登录；环线 r1 与冒险 r2 分榜；本周 / 历史分开；另有跨城总榜（同模式、同输入方式、人榜/AI 仍隔离）；服务端重放 WPM > 600 进 AI 榜（≤ 600 可认领回人榜） |
| 拼写反馈 | 游戏页顶部模式标签下方提供「拼写有误？」；建议写法必填；只写入 sidecar，不自动改站名数据 |

自定义行程和专项加练只记入当前城市的本地档案。完成常规整线后，首页地图会点亮对应线路。

## 排行榜交互

排行榜遵守以下产品约束，修改时不要破坏：

1. 常规局点击「开始」或按 Space 后计时。只有符合发榜条件的路线会请求一次性排位局。
2. 结算页提供“发到排行榜”按钮，只有用户主动点击才提交。
3. 首次发榜先要求输入 2–12 个字符的昵称；以后沿用匿名车票中的昵称。
4. 服务端按相同站名和输入方案重放输入轨迹并重新计算成绩，不信任客户端分数。
5. 发榜成功后立即跳到当前城市、模式、线路和输入方式对应的排行榜。
6. 排行榜不可用时游戏仍可正常完成，本地成绩照常保存。

匿名身份由一年有效的 HttpOnly Cookie 保存，不需要账号。清除站点 Cookie 会获得新的匿名身份；当前不支持跨设备同步。

### 榜单划分与排序

| 榜单 | 划分维度 | 排序 |
| --- | --- | --- |
| 环线 r1 | 城市、线路、输入方式 | 总分、准确率、完成站数、较早达成 |
| 冒险 r2 | 城市、输入方式 | 旅程分、准确率、WPM、目标输入量、较早达成 |
| 跨城总榜 | 模式、输入方式、人榜/AI；限时再跨线路 | 与对应模式相同；每位玩家只保留一条最佳 |

双拼方案共用一个输入方式榜，但榜单会显示玩家使用的具体方案。每位匿名玩家在每个榜单中只保留本周最佳和历史最佳。周榜按上海时区的 ISO 周切换。

环线总分为 `round(wpmRaw × accuracy01²)`，其中 `wpmRaw = 正确键数 / 经过分钟数`、`accuracy01 = 正确键数 / 总键数`。冒险榜 r2 使用服务端旅程分：

```text
基础分 = round(wpmRaw × accuracy01²)
持续系数 = min(1, elapsedMs / 30000)
路线系数 = 0.75 + 0.25 × min(1, √(targetUnits / referenceUnits))
旅程分 = round(基础分 × 持续系数 × 路线系数)
```

`targetUnits` 是服务端根据冻结路线计算的规范目标输入量，不接受客户端上传值：

| 输入方式 | `targetUnits` 口径 | 最低参榜 | `referenceUnits` |
| --- | --- | ---: | ---: |
| 全拼 | 无空格规范全拼目标串字符数 | 100 | 300 |
| 粤拼（香港） | 免声调粤拼目标串字符数 | 100 | 300 |
| 英文（伦敦） | 规范英文目标串字符数，包含单词间必输空格，不含其他标点 | 100 | 300 |
| 双拼 | 按本局方案转换后的目标按键数 | 60 | 180 |
| 汉字 | 目标汉字和数字字符数 | 30 | 80 |

短路线仍可正常练习，但不能发到冒险榜。30 秒以内的成绩按实际持续时间折算，达到标准输入量后路线系数不再增加。完成站数保留用于展示，不再是冒险榜主排序指标。本项目的 WPM 是“每分钟正确按键数”，不除以 5；英文单词空格是正确按键，中文罗马字的视觉音节空格不参与输入或计分。公式使用未取整的 `wpmRaw`，API 和界面显示的是四舍五入后的 WPM。

## 系统结构

```text
浏览器
├── Next.js 静态站：页面、游戏、本地进度
├── 版本化单城地图 JSON：按需预加载、长期缓存、失败可降级
├── /api/leaderboard/v1/*
└── /api/pk/v1/ws
        ↓ 同域 HTTP / WebSocket
Caddy
├── 静态文件
└── 反向代理 → Node/Hono sidecar
                  ├── 排行榜 → SQLite
                  └── 1:1 PK → 内存房间
```

- Next.js 16 使用静态导出，生产环境没有 Next.js 服务端进程。
- 单城地图是 Caddy 直接托管的预压缩静态资源，不会占用排行榜 sidecar；高德、TfL 与 OSM 只在离线生成时访问，浏览器运行时不加载第三方地图 SDK、瓦片或 API key；每城 gzip 构建预算上限为 60 KiB。
- 游戏进度存放在 `localStorage`。
- 动态排行榜和 1:1 PK 共用独立 Node sidecar，端口为 `4320`。
- PK 房间不持久化，限制为 100 个房间 / 200 条连接，断线即结束本局；匿名聚合使用量写入现有 SQLite。
- 排行榜页面使用 SWR，每 15 秒刷新一次。
- SQLite 使用 WAL，并在启动时自动创建或迁移表结构。

关键模块和数据流详见[项目维护指南](docs/MAINTAINER_GUIDE.md)。

## 本地开发

需要 Node.js 20 或更高版本，以及 Python 3.10 或更高版本。常规构建中的地图校验只使用 Python 标准库，不需要联网或安装 `pypinyin`。

```bash
npm install
npm run dev:all
```

默认地址：

- Web：`http://localhost:3000`
- 排行榜 API：`http://localhost:4320/api/leaderboard/v1`
- PK WebSocket：`ws://localhost:4320/api/pk/v1/ws`
- PK 使用统计：`http://localhost:4320/api/pk/v1/stats`
- 本地 SQLite：`.data/leaderboard.sqlite`

只启动前端可运行 `npm run dev`，但排行榜和联机 PK 不可用。只启动 API 可运行 `npm run dev:leaderboard`。

重新生成或按高德对齐站名时，需要数据工具链（推荐 anaconda 的 `pypinyin`、`zhconv`），完整流水线见[维护指南](docs/MAINTAINER_GUIDE.md)：

```bash
# 默认只校准已有线路；计划扩线时才显式加 --add-missing，并审查 OSM 几何
/Users/jimmymacmini/anaconda3/bin/python data/align_metro_to_amap.py
# 各城：python3 data/correct_map_station_outliers.py --city <city> --threshold 5
python3 data/generate_city_map_scenes.py --all
npm test && python3 data/generate_city_map_scenes.py --all --validate-only
```

伦敦不用高德或拼音依赖；TfL 站名/站序与 OSM 场景都在构建机离线生成：

```bash
python3 data/generate_london_metro.py --refresh
python3 data/generate_city_boundaries.py --city london
python3 data/generate_city_map_scenes.py --city london --refresh
```

新增城市先完成维护指南列出的少量城市登记，再用同一个可续跑命令完成高德主数据、首页边界、OSM 几何场景和资源打包；`--dry-run` 只做登记检查，不联网、不写文件：

```bash
/Users/jimmymacmini/anaconda3/bin/python data/onboard_amap_city.py --city <city> --dry-run
/Users/jimmymacmini/anaconda3/bin/python data/onboard_amap_city.py --city <city>
```

正式上线（唯一入口）：

```bash
bash ~/ops-hub/deploy/subway-typing/deploy.sh
```

## 验证

```bash
npm test
python3 data/generate_city_map_scenes.py --all --validate-only
npx tsc --noEmit
npm run lint
npm run build
npm run build:leaderboard
rg -l "game-start-btn" out/_next/static/chunks/*.css
```

`npm test` 覆盖打字/双拼、中文罗马字视觉分音节与伦敦英文空格、高德对齐策略、地图加载与路径、排行榜重放、PoW、异常分流、认领、幂等、冒险 r2 与历史回填，以及 PK 房间状态机、真实 WebSocket 握手和 Origin 拒绝。[本地 Playwright 验收](docs/MAINTAINER_GUIDE.md#练习功能验收)覆盖跨线、专项、PB、打卡和双主题。全城校验会检查 canonical 场景、manifest、内容哈希、预压缩文件和 60 KiB 预算完全一致。`npm run build` 会在 Next.js 构建前再次执行全城场景校验，不会在发布时联网重抓 OSM。构建产物 CSS 必须仍含 `game-start-btn`（防止 LightningCSS 丢开局按钮样式）。

## 生产发布

只使用 ops-hub 中的正式发布脚本：

```bash
bash ~/ops-hub/deploy/subway-typing/deploy.sh
```

脚本使用本地互斥锁避免同一工作机并发发布，构建并发布静态前端和排行榜 API；已有生产库时会在重启前生成 SQLite 一致性备份，然后更新 systemd/Caddy 配置并检查首页、排行榜页面、健康接口、地图 gzip/缓存响应和数据库完整性。不要只上传 `out/`，否则页面虽然可访问，发榜功能会失效。

生产运维要点：

- systemd 服务：`subway-typing-leaderboard.service`
- 健康接口：`https://typing.lemonation.cloud/api/leaderboard/v1/health`
- SQLite 数据必须跨发布保留，不能随应用目录一起删除
- 地图和 Next.js 内容哈希文件由 Caddy 直接返回；未引用的旧文件按服务器 mtime 超过 370 天后清理，当前 manifest 引用的地图文件不会删除
- 通过正式脚本发布且生产库已存在时，重启前备份存放在持久化目录的 `backups` 子目录；不要用普通文件复制替代 WAL 一致性备份
- 更完整的部署结构、环境变量和排障命令见[项目维护指南](docs/MAINTAINER_GUIDE.md)

## 文档索引

- [项目维护指南](docs/MAINTAINER_GUIDE.md)：功能、模块、数据流、排行榜约束、开发和生产运维
- [排行榜 OpenAPI](docs/leaderboard-openapi.yaml)：API 请求、响应和错误契约
- [架构决策](.gsd/DECISIONS.md)：匿名排行榜与冒险榜的关键决策
- [冒险榜 r2 规则](tasks/adventure-leaderboard-v2/README.md)：旅程分、路线门槛、历史回填与验收标准
- [历史研究索引](docs/research/README.md)：早期对标、地图和视觉研究，不代表当前实现
- `docs/design-references/`：设计迭代截图，仅作视觉参考

## 维护红线

- 写 Next.js 代码前先读本项目安装版本自带的 Next.js 文档，不按旧版经验猜 API。
- 不要把排行榜改成自动上传；发榜必须由用户在结算页主动触发。
- 不要把冒险成绩混入环线榜。
- 不要接受客户端计算的分数作为排名依据。
- 改变计分、榜单划分或重放规则时，必须升级排行榜规则版本。
- 中国大陆及香港新增城市或更新站名/站序时先以高德开通数据对齐；伦敦使用 TfL Unified API；轨道几何统一用 OSM。不要把站名/站序权威源与几何源混成一个来源。
- 不要手工修改内容哈希地图文件或 manifest；修改 canonical 场景后必须重新打包并执行全城校验。
- 不要提交 `out/`、`dist-leaderboard/`、本地数据库、缓存或依赖目录；生成器管理的 `public/map-scenes` 版本化文件及场景 manifest 是运行时必需资产，必须与 canonical 场景一起提交。

---

## English

**Subway Typing** is a typing game played along real metro lines. Pick a city (18 of them, including Hong Kong, Taipei, London, Shenzhen, Beijing and Shanghai), pick a line, and type each station name as the train moves along the map. Input methods: full pinyin, six double-pinyin schemes, Cantonese Jyutping for Hong Kong, English for London, or your system IME. There are free and 60-second modes, an anonymous server-verified leaderboard, and live 1v1 races. Live at <https://typing.lemonation.cloud>.

Next.js static export with a Node leaderboard and PK sidecar. Station data comes from Amap and TfL; track geometry comes from OpenStreetMap.

## License

Code: [MIT](LICENSE). Map geometry © OpenStreetMap contributors, [ODbL](https://opendatacommons.org/licenses/odbl/).
