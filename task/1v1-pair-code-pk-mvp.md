# 1:1 配对码打字 PK MVP 调研与实施方案

更新日期：2026-07-17
状态：已于 2026-07-17 发布并通过生产冒烟测试
范围：只做 1:1、配对码连接、60 秒娱乐 PK

> 2026-07-17 实施记录：代码、单元/集成测试、静态构建和双浏览器完整对局均已通过；生产环境、Caddy 和远端服务均未改动，等待用户确认后再发布。

## 1. 结论

- **[HIGH] 当前腾讯云、Caddy、静态 Next.js 和 Node/Hono sidecar 可以直接承接这个 MVP。** 不需要购买新服务器，不需要把 Next.js 改成服务端渲染，也不需要增加 Redis、消息队列、WebRTC 或独立匹配服务。
- **[HIGH] 推荐在现有 `subway-typing-leaderboard.service` 进程中增加 WebSocket 路由。** 当前安装的 `@hono/node-server@2.0.9` 已原生提供 `upgradeWebSocket`；只需增加 `ws` 运行时依赖。Hono 官方已弃用旧的 `@hono/node-ws`。
- **[HIGH] MVP 应独立于排行榜。** PK 是娱乐局，服务端只转发实时进度并汇总客户端结算，不写排行榜、不自动发榜、不改现有 loop/adventure 规则版本。这样不会破坏“结算页由用户主动发榜”和“服务端重放排位成绩”的既有红线。
- **[HIGH] 第一版只做现有 60 秒限时挑战。** 房主选择城市、线路、输入方式和双拼方案；加入者使用完全相同的配置。双方准备后统一倒计时，实时看对方进度，60 秒后按现有 loop 计分顺序判定胜负。
- **[MEDIUM] 建议上线时先限制为最多 100 个活跃房间 / 200 条玩家连接，并在生产机做 100 房间压测后再决定是否上调。** 网络预算足够；最终安全并发上限仍应由共享 2 核 CPU、3.6 GiB 内存上的实测决定。

一句话方案：

> 静态前端继续由 Caddy 托管；浏览器通过同域 `wss://typing.lemonation.cloud/api/pk/v1/ws` 连接现有 Node sidecar；sidecar 用内存 `Map` 保存两人房间并转发每秒 5 次以内的进度快照。

## 2. MVP 产品定义

### 2.1 用户流程

1. 玩家从首页进入“联机 PK”。
2. 房主选择线路，点击“创建房间”。
3. 服务端返回 6 位配对码，例如 `7KDM4Q`。
4. 房主把配对码发给朋友。
5. 对方进入“联机 PK”，输入配对码。
6. 页面展示双方、城市、线路、输入方式和双拼方案。
7. 双方点击“准备”。
8. 服务端同时下发 3 秒倒计时。
9. 双方进行同一条线路的 60 秒挑战，页面显示对手的站数、当前站进度、WPM 和准确率。
10. 60 秒结束，双方看到同一份胜负结果。
11. 可选择“再来一局”或退出；成绩不进入排行榜。

建议文案：

- 入口：`双人 PK`
- 创建：`创建房间`
- 加入：`输入 6 位配对码`
- 等待：`等待对手上车`
- 准备：`我准备好了`
- 倒计时：`列车即将发车`
- 属性说明：`娱乐对局，不计排行榜`

### 2.2 固定规则

| 项目 | MVP 决定 |
| --- | --- |
| 人数 | 只允许 2 人 |
| 模式 | 只做 loop，固定 60 秒 |
| 路线 | 房主选择一条完整线路 |
| 城市 | 沿用当前 14 城 |
| 输入方式 | 双方必须相同 |
| 双拼方案 | 输入方式为双拼时，双方必须相同 |
| 开始方式 | 双方准备后，服务端发 3 秒倒计时 |
| 实时同步 | 每名玩家最多 5 次/秒进度快照 |
| 胜负顺序 | 复用 loop：分数高 → 准确率高 → 完成站数多 → 平局 |
| 排行榜 | 完全不写入 |
| 持久化 | 不保存房间和比赛 |
| 断线 | MVP 中断线即结束本局 |

**[HIGH] 双方必须使用相同输入方式。** 本项目 WPM 是“每分钟正确按键数”，全拼、双拼、汉字的目标单位不同；混用输入方式会让速度比较失去可解释性。

**[HIGH] 胜负顺序应复用现有 loop 规则。** 当前 `typing-engine` 已计算 WPM、准确率和 `round(wpmRaw × accuracy²)` 分数，排行榜服务也已定义 loop 的稳定比较顺序。PK 不应另造一套看似相似但细节不同的公式。

### 2.3 明确不做

以下内容全部排除在 MVP 外：

- 随机匹配、公开房间列表
- 三人以上房间、观战
- 好友系统、登录、跨设备身份
- 聊天、语音、表情
- 自定义比赛时长
- adventure 长路线竞速
- 中途加入、断线续局
- 服务端逐键判定、反作弊、录像回放
- PK 排行榜或自动提交现有排行榜
- Redis、多实例同步、跨机房房间
- WebRTC、STUN、TURN、P2P
- 原生 App 推送或后台保活

这些功能一旦加入，会显著扩大状态恢复、安全、计分可信度或基础设施范围，不符合“只做一个能玩的 1:1 MVP”。

## 3. 当前系统适配度

### 3.1 现有架构

```text
浏览器
├── Next.js 16 静态页面
├── 本地 TypingGame / typing-engine
└── 同域 API
        ↓
Caddy
├── 静态文件
├── /api/leaderboard/v1/* → Node/Hono :4320
└── /api/pk/v1/*          → Node/Hono :4320（新增）
        ↓
单个 Node 进程
├── 现有排行榜 REST + SQLite
└── 新增 PK WebSocket + 内存房间
```

**[HIGH] 不能把 WebSocket 写成 Next.js Route Handler。** 项目使用 `output: "export"`，生产环境没有 Next.js 服务端；官方静态导出文档也明确不支持依赖请求运行时的动态 Route Handler。动态功能必须进入现有 sidecar。

**[HIGH] Caddy 已能代理 WebSocket。** `reverse_proxy` 会自动完成 HTTP Upgrade 并转为双向隧道，不需要手写 `Connection` 或 `Upgrade` 请求头。

**[HIGH] 单实例内存房间与当前部署模型吻合。** 生产只有一个 `subway-typing-leaderboard.service` 实例；MVP 房间只存活数分钟，服务重启后允许失效，因此数据库和 Redis 都不会提供必要价值。

### 3.2 生产容量快照

2026-07-17 只读巡检：

| 指标 | 当前值 | 判断 |
| --- | ---: | --- |
| 机器 | 2 核 / 3.6 GiB / 59 GiB | 共享多项目宿主 |
| 系统可用内存 | 约 1.7 GiB | MVP 有余量，但必须压测 |
| 磁盘 | 31 GiB 已用 / 27 GiB 可用 / 54% | 房间不落盘，影响可忽略 |
| 排行榜 sidecar RSS | 约 63 MiB | 当前很轻 |
| sidecar CPU | 空闲时接近 0% | 当前很轻 |
| sidecar 文件描述符 | 23 | 当前连接压力很低 |
| 近 10 天平均出网 | 约 155 Kbps | 折算约 50 GB/月 |
| 近 24 小时平均出网 | 约 337 Kbps | 折算约 109 GB/月 |
| 近 24 小时一分钟峰值 | 约 8.2 Mbps | 低于 30 Mbps 峰值 |
| 套餐 | 30 Mbps / 1600 GB 每月出流量 | 网络余量充足 |

**[HIGH] 目前带宽不是阻碍。** 腾讯云轻量应用服务器流量包只统计公网出流量。1600 GB/月允许长期平均约 5 Mbps；当前近 24 小时平均出网约 0.34 Mbps。

### 3.3 MVP 网络预算

建议把一条 `progress` JSON 控制在 256 字节左右，每名玩家最多发送 5 次/秒：

```text
单房间服务端出网
≈ 2 名玩家 × 5 条/秒 × 256 字节
≈ 2.5 KiB/秒
≈ 20 Kbps
```

由此估算：

| 同时房间 | PK 出网估算 | 加上当前业务后的判断 |
| ---: | ---: | --- |
| 10 | 约 0.2 Mbps | 很轻 |
| 50 | 约 1.0 Mbps | 有充分余量 |
| 100 | 约 2.0 Mbps | 带宽仍可承接 |

**[MEDIUM] 上表是协议预算，不是容量承诺。** JSON、WebSocket、TLS 和 TCP 存在额外开销；CPU 和内存也必须通过真实 `ws` 客户端压测验证。初始硬上限建议为 100 房间，而不是无限创建。

## 4. 技术选型

### 4.1 为什么选 WebSocket

| 方案 | 结论 | 原因 |
| --- | --- | --- |
| WebSocket | 采用 | 浏览器兼容成熟、双向、现有 Hono/Caddy 直接支持 |
| 短轮询 | 不采用 | 5 Hz 进度会制造大量重复 HTTP 请求和状态竞态 |
| SSE + POST | 不采用 | 下行为流、上行另走 POST，组件比 WebSocket 多 |
| WebRTC | 不采用 | 仍需信令，并引入 NAT/STUN/TURN；两人小消息没有收益 |

**[HIGH] 标准 `WebSocket` API 适合本需求。** 它提供浏览器与服务器之间的持续双向通道，且兼容性成熟。

**[HIGH] 标准 `WebSocket` 没有自动背压。** 因此客户端必须限制进度发送频率，并在 `bufferedAmount` 过高时丢弃中间进度快照。进度是“最新状态”，不是必须逐条送达的事件。

建议客户端发送规则：

```ts
if (
  socket.readyState === WebSocket.OPEN &&
  socket.bufferedAmount < 16 * 1024
) {
  socket.send(JSON.stringify(progress));
}
```

### 4.2 Hono / Node 接法

当前版本：

```text
@hono/node-server 2.0.9
hono               4.12.30
Node build target  20
```

安装：

```bash
npm install ws
npm install -D @types/ws
```

**[HIGH] 使用 `@hono/node-server` 自带的 `upgradeWebSocket`。** 不安装已弃用的 `@hono/node-ws`。

最小接线形态：

```ts
import { serve, upgradeWebSocket } from "@hono/node-server";
import { WebSocketServer } from "ws";

const wss = new WebSocketServer({
  noServer: true,
  maxPayload: 4 * 1024,
  perMessageDeflate: false,
});

app.use("/api/pk/v1/ws", async (c, next) => {
  if (c.req.header("origin") !== "https://typing.lemonation.cloud") {
    return c.text("Forbidden", 403);
  }
  await next();
});

app.get(
  "/api/pk/v1/ws",
  upgradeWebSocket(() => ({
    onMessage(event, ws) {
      handlePkMessage(event.data, ws);
    },
    onClose(_event, ws) {
      handlePkDisconnect(ws);
    },
  }))
);

serve({
  fetch: app.fetch,
  port: 4320,
  websocket: { server: wss },
});
```

这段代码只说明官方接法；正式实现应把协议解析、房间状态和限流放在独立模块中。

### 4.3 为什么使用新的 `/api/pk/v1`

现有 `server/leaderboard/app.ts` 对 `/api/leaderboard/v1/*` 统一套用了 CORS 和 body limit 中间件。

**[HIGH] Hono 官方提示，WebSocket upgrade 路由与修改响应头的中间件可能冲突。** 使用独立 `/api/pk/v1/ws` 可以避免让现有 REST CORS 中间件碰到升级响应；WebSocket 握手改为显式校验 `Origin`。

建议：

- REST 排行榜继续使用 `/api/leaderboard/v1`。
- PK WebSocket 使用 `/api/pk/v1/ws`。
- PK 健康接口使用 `/api/pk/v1/health`。
- Caddy 将两段路径都代理到同一个 `127.0.0.1:4320`。

## 5. 服务端设计

### 5.1 房间状态机

```mermaid
stateDiagram-v2
    [*] --> waiting: 房主创建
    waiting --> ready_check: 对手加入
    ready_check --> countdown: 双方准备
    countdown --> playing: 3 秒结束
    playing --> finished: 双方结算或 60 秒到
    waiting --> closed: 超时或房主离开
    ready_check --> closed: 任一方离开
    countdown --> closed: 任一方离开
    playing --> closed: 任一方断线
    finished --> closed: 结果保留 2 分钟
    closed --> [*]
```

建议内存结构：

```ts
interface PkRoom {
  code: string;
  state: "waiting" | "ready_check" | "countdown" | "playing" | "finished";
  createdAt: number;
  expiresAt: number;
  config: PkMatchConfig;
  host: PkPlayer;
  guest: PkPlayer | null;
  countdownTimer: NodeJS.Timeout | null;
  finishTimer: NodeJS.Timeout | null;
}

interface PkPlayer {
  role: "host" | "guest";
  nickname: string;
  socket: PkSocket;
  ready: boolean;
  lastSeq: number;
  lastMessageAt: number;
  progress: PkProgress | null;
  result: PkResult | null;
}
```

房间生命周期建议：

| 状态 | 超时 |
| --- | ---: |
| 等待加入 | 10 分钟 |
| 已加入但未准备 | 5 分钟 |
| 倒计时 | 3 秒 |
| 比赛 | 60 秒 + 10 秒结算余量 |
| 完成结果 | 2 分钟 |
| 清理扫描 | 每 30 秒 |

使用 `Map<string, PkRoom>` 即可。定时器应调用 `.unref()`，避免清理定时器阻止进程正常退出。

### 5.2 配对码

建议字符集：

```text
ABCDEFGHJKLMNPQRSTUVWXYZ23456789
```

排除 `I`、`O`、`0`、`1`，减少口述和抄写错误。

建议长度：6 位。

```text
32^6 = 1,073,741,824 种组合
```

**[HIGH] 使用 Node `crypto.randomInt()` 逐位生成。** Node 官方说明该实现避免模偏差。生成后检查 `rooms.has(code)`，发生碰撞则重试。

配对码必须：

- 转为大写并去除空格。
- 只在 WebSocket 消息体中提交。
- 不放 URL path 或 query，避免进入 Caddy access log。
- 房间结束后立即失效。
- 配合加入尝试限流；不能把 6 位码当作长期身份凭据。

### 5.3 比赛配置

```ts
interface PkMatchConfig {
  mode: "loop";
  city: string;
  lineId: string;
  inputMethod: "quanpin" | "shuangpin" | "hanzi";
  shuangpinScheme: ShuangpinScheme;
  durationSeconds: 60;
}
```

**[HIGH] 服务端必须使用 `getCityData()` / `getLineData()` 验证配置。** 客户端只提交稳定的 `city` 和 `lineId`，不提交自定义站名数组。双方最终使用服务端确认后的 canonical 配置。

### 5.4 消息协议

所有消息包含版本字段：

```ts
type ProtocolVersion = 1;
```

客户端 → 服务端：

```ts
type PkClientMessage =
  | {
      v: 1;
      type: "create_room";
      requestId: string;
      nickname: string;
      config: PkMatchConfig;
    }
  | {
      v: 1;
      type: "join_room";
      requestId: string;
      nickname: string;
      code: string;
    }
  | { v: 1; type: "ready" }
  | { v: 1; type: "progress"; progress: PkProgress }
  | { v: 1; type: "finish"; result: PkResult }
  | { v: 1; type: "leave" };
```

服务端 → 客户端：

```ts
type PkServerMessage =
  | { v: 1; type: "room_created"; code: string; config: PkMatchConfig }
  | { v: 1; type: "room_joined"; code: string; config: PkMatchConfig }
  | { v: 1; type: "peer_joined"; nickname: string }
  | { v: 1; type: "ready_state"; host: boolean; guest: boolean }
  | { v: 1; type: "start"; countdownMs: 3000; matchId: string }
  | { v: 1; type: "peer_progress"; progress: PkProgress }
  | { v: 1; type: "match_result"; winner: "host" | "guest" | "draw"; host: PkResult; guest: PkResult }
  | { v: 1; type: "peer_left" }
  | { v: 1; type: "error"; code: string; message: string; requestId?: string };
```

进度快照：

```ts
interface PkProgress {
  seq: number;
  stationsCompleted: number;
  currentStationIndex: number;
  currentTargetTyped: number;
  currentTargetTotal: number;
  wpm: number;
  accuracy: number;
}
```

结算：

```ts
interface PkResult {
  score: number;
  wpm: number;
  accuracy: number;
  stationsCompleted: number;
}
```

规则：

- 每个 socket 建立后只能绑定一个房间和一个角色。
- 绑定后消息不再携带房间码。
- `seq` 必须严格递增；过期进度直接忽略。
- 只转发最新进度，不排队补发旧进度。
- `finish` 只接受一次。
- 双方都提交 `finish` 后立即结算；比赛开始 70 秒后仍缺少一方结算时，使用该方最后一条进度计算结果，没有任何进度则判为弃权。
- 未进入对应状态的消息返回 `invalid_state`。
- 不能把对手提交的昵称或错误文案作为 HTML 插入页面。

### 5.5 倒计时与公平性

MVP 使用：

```text
服务端向两端发送 start { countdownMs: 3000 }
客户端收到后在本地倒计时 3 秒
```

**[MEDIUM] 这会产生约等于双方消息到达时间差的起跑偏差，但对娱乐 MVP 可接受。** 不要使用客户端绝对 `Date.now()` 直接对齐，因为用户设备时钟可能不准。

验收时若两端起跑差经常超过 250 ms，再增加一次 ping/pong 时钟偏移估算；不要在 MVP 首版预先引入完整时钟同步协议。

### 5.6 心跳与退出

**[HIGH] 必须使用 ping/pong 清理半开连接。** `ws` 官方说明，网络中断可能让两端都暂时不知道连接已失效。

建议：

- 服务端每 30 秒发送一次 ping。
- 一轮未收到 pong 标记为异常，下一轮仍未恢复则 `terminate()`。
- 客户端页面退出时调用 `socket.close(1000, "leave")`。
- `pagehide` / 组件卸载时关闭连接，避免影响浏览器 bfcache。
- 服务停机时停止接收新房间，对现有连接发送 `1001 Going Away`，短暂等待后强制终止。

## 6. 前端接入方案

### 6.1 新增文件

建议新增：

```text
src/app/pk/[city]/layout.tsx
src/app/pk/[city]/page.tsx
src/components/PkLobby.tsx
src/components/PkOpponentProgress.tsx
src/lib/pk-types.ts
src/lib/pk-client.ts
server/pk/room-manager.ts
server/pk/protocol.ts
server/pk/room-manager.test.ts
server/pk/websocket.test.ts
```

`src/app/pk/[city]/layout.tsx` 应像现有 play/leaderboard/lines 路由一样，从 `CITY_ORDER` 导出 `generateStaticParams()`，保证 14 城都能被静态导出。

### 6.2 复用 `TypingGame`

当前 `TypingGame` 已经具备：

- 60 秒计时
- 显式开始门闩
- WPM、准确率、分数和站数
- 全拼、双拼、汉字输入
- 地图、列车和结算 UI
- 输入轨迹采集

不要复制一份 `TypingGame`。建议只增加三个窄接口：

```ts
interface TypingGameProps {
  remoteStartNonce?: string;
  onProgress?: (progress: PkProgress) => void;
  pkOpponent?: {
    nickname: string;
    progress: PkProgress | null;
  };
}
```

行为：

- `remoteStartNonce` 改变时调用现有 `beginGame()`，并隐藏手动开始按钮。
- `onProgress` 在对局中最多每 200 ms 触发一次。
- `pkOpponent` 只负责在现有游戏 UI 增加对手进度条和地图幽灵车，不改变输入状态机；地图按最新快照逐帧插值，离开安全视口后退化为方位/站距提示。

**[HIGH] PK 页面不要调用现有 `PlayPageInner.startGame()`。** 那条路径会创建一次性排位局；PK 应直接准备 `stations` 后以不带 `rankedRunId` 的方式渲染 `TypingGame`，避免产生无用排位记录或误触发发榜流程。

### 6.3 连接状态

前端 reducer 建议包含：

```text
idle
connecting
choosing
waiting
ready_check
countdown
playing
finished
disconnected
error
```

关闭或失败时必须给出可理解的结果：

| 错误 | 用户文案 |
| --- | --- |
| `room_not_found` | 配对码不存在或已经过期 |
| `room_full` | 房间已经坐满 |
| `room_expired` | 房间已过期，请重新创建 |
| `peer_left` | 对手已离开，本局未完成 |
| `server_busy` | 当前联机人数较多，请稍后再试 |
| socket 连接失败 | 联机服务暂不可用，单人模式不受影响 |

MVP 不自动重连。刷新页面或网络中断会离开房间，这一点应在等待页写明。

## 7. 安全和滥用控制

### 7.1 握手

- **[HIGH] 生产只使用 `wss://`。**
- **[HIGH] 每次握手严格校验完整 `Origin` 等于 `https://typing.lemonation.cloud`。**
- 本地开发额外允许 `http://localhost:3000`。
- 不使用通配符、后缀匹配或 `includes()`。
- PK 不依赖排行榜 Cookie，也不创建登录态。

RFC 6455 和 OWASP 都把 `Origin` 校验列为阻止跨站 WebSocket 滥用的关键边界。

### 7.2 消息

建议硬限制：

| 限制 | MVP 值 |
| --- | ---: |
| `ws.maxPayload` | 4 KiB |
| 单连接消息速率 | 短时 20 条/秒 |
| progress 接受频率 | 5 条/秒 |
| 昵称 | 1–12 个字素，NFKC，拒绝控制字符 |
| 房间码 | 6 位固定字符集 |
| 活跃房间 | 100 |
| 活跃玩家连接 | 200 |
| 单 IP 创建房间 | 10 次/小时 |
| 单 IP 尝试加入 | 30 次/分钟 |

`ws` 默认最大消息可达 100 MiB，远大于本协议需要；必须显式收紧 `maxPayload`。

建议关闭 `perMessageDeflate`：

- 协议消息很小，压缩收益有限。
- 减少 zlib CPU 和内存复杂度。
- OWASP 对带秘密数据的 WebSocket 压缩也建议谨慎。

### 7.3 日志

记录：

- 连接建立/关闭
- 房间创建/加入/开始/结束
- Origin 拒绝
- 房间满、房间过期
- 限流、无效消息、超大消息
- 异常关闭码

不要记录：

- 完整 WebSocket 消息
- 配对码原文
- Cookie
- 未来可能加入的恢复 token
- 用户逐键输入

可记录配对码的短哈希，便于关联同一房间日志而不泄露可加入凭据。

## 8. Caddy、构建和部署

### 8.1 Caddy

新增：

```caddyfile
handle /api/pk/v1/* {
	reverse_proxy 127.0.0.1:4320 {
		stream_close_delay 5m
	}
}
```

**[HIGH] 不需要手动设置 Upgrade 请求头。**

**[HIGH] Caddy 默认会在配置 reload 时关闭旧配置上的 WebSocket。** `stream_close_delay 5m` 可让已有短局自然结束，减少发布时集体断线；systemd 重启 Node 进程仍会结束当前房间，因此部署前端/sidecar 时应接受“在局用户会掉线”的 MVP 限制。

### 8.2 构建依赖

实施前 `server/leaderboard/runtime-package.json` 只有 `better-sqlite3`；本地实现现已按下列方案补齐：

1. 主 `package.json` 增加 `ws`。
2. devDependencies 增加 `@types/ws`。
3. `build:leaderboard` 增加 `--external:ws`。
4. `server/leaderboard/runtime-package.json` 增加固定版本的 `ws`。
5. 保留现有 Node 20 构建目标。

服务名可以暂时继续叫 `subway-typing-leaderboard.service`，避免为 MVP 做运维改名；systemd `Description` 可改成 `Subway Typing API`.

### 8.3 优雅停机

当前 `server/leaderboard/index.ts` 的 shutdown 只调用 `server.close()` 和 `db.close()`。加入 WebSocket 后应改为：

1. 标记 room manager 为 draining，拒绝新建房间。
2. 向所有 socket 发送 `1001 Going Away`。
3. 清理房间定时器和 heartbeat。
4. 给连接最多 5 秒正常关闭。
5. 仍未关闭的连接 `terminate()`。
6. `wss.close()`。
7. 关闭 HTTP server 和 SQLite。

这样能保证 systemd 的 `TimeoutStopSec=15` 内完成。

### 8.4 健康检查

`GET /api/pk/v1/health` 建议返回：

```json
{
  "status": "ok",
  "protocolVersion": 1,
  "activeConnections": 0,
  "activeRooms": 0,
  "playingRooms": 0,
  "maxRooms": 100,
  "draining": false
}
```

生产部署脚本增加：

- HTTP health 检查。
- 使用 `ws` 客户端完成一次真实 upgrade。
- 创建房间后正常关闭。
- 保留现有首页、排行榜、地图、SQLite 完整性检查。

## 9. 测试计划

### 9.1 单元测试

`room-manager.test.ts`：

- 配对码字符集和长度正确
- 碰撞自动重试
- 同一房间最多两人
- 不存在、已满、过期错误
- 只有双方 ready 才倒计时
- 非法状态消息被拒绝
- 过期房间定时清理
- 任一方断开即结束房间
- 比赛结果排序与现有 loop 规则一致
- 房间/连接硬上限

`protocol.test.ts`：

- 非 JSON
- 未知版本和未知类型
- 缺字段、错误字段类型
- 超长昵称
- 非法城市/线路/输入方式
- 重复或倒退的 `seq`
- 超频 progress
- 重复 finish

### 9.2 WebSocket 集成测试

使用 `ws` 作为 Node 测试客户端，启动随机端口：

1. A 创建房间。
2. B 输入配对码加入。
3. 双方 ready。
4. 双方收到同一 matchId 和倒计时。
5. A 的 progress 只到达 B，B 的只到达 A。
6. 双方 finish。
7. 双方收到相同胜负结果。
8. 测试 Origin 拒绝、房间满、断线、超大消息和限流。
9. shutdown 后没有遗留 timer 或 socket。

### 9.3 浏览器验收

至少覆盖：

- 桌面 Chrome ↔ 桌面 Chrome
- 桌面 Chrome ↔ Android Chrome
- 全拼
- 同一套双拼
- 汉字 IME
- 日间/夜间主题
- 对手未加入、对手加入、双方准备
- 一方中途关闭页面
- 60 秒自然结束
- “再来一局”
- 联机服务不可用时单人游戏仍正常
- PK 结束后没有排行榜写入或自动跳榜

### 9.4 生产机压测门槛

先测试 50 房间，再测试 100 房间；每房间两条连接、每人 5 Hz progress、持续 60 秒。

初始验收目标：

| 指标 | 门槛 |
| --- | ---: |
| 100 房间建立成功率 | 100% |
| progress 转发 p95 | 小于 250 ms |
| sidecar RSS | 小于 300 MiB |
| 整机可用内存 | 不低于 500 MiB |
| 进程崩溃 / 未捕获异常 | 0 |
| 结束后遗留房间 / socket | 0 |
| PK 总出网 | 长时间低于 5 Mbps |

**[MEDIUM] 这些是首轮运行门槛，需按生产压测结果调整。** 如果 100 房间对共享 CPU 影响明显，直接把初始上限降到 50；MVP 不需要为了追求数字而引入多实例。

常规验证仍需通过：

```bash
npm test
npx tsc --noEmit
npm run lint
npm run build
npm run build:leaderboard
```

## 10. 实施顺序

### P0：服务端协议

- 增加 `ws` 依赖和 Hono upgrade
- 完成协议守卫
- 完成 room manager 和状态机
- 配对码、TTL、限流、房间上限
- 心跳和优雅停机
- 单元与 WebSocket 集成测试

### P1：前端可玩闭环

- 新增 `/pk/[city]` 静态页面
- 创建/加入/等待/准备 UI
- 最小扩展 `TypingGame`
- 对手实时进度
- 统一倒计时
- 赛后胜负和再来一局

### P2：生产化

- Caddy 新路由
- runtime package
- deploy smoke test
- Netdata / health 指标
- 50、100 房间生产压测
- 更新 README 和维护指南

完成标准：

> 两台不同设备可通过 6 位配对码进入同一条 60 秒线路；双方准备后开始；比赛中可看到对方进度；结束后两端胜负一致；退出或断线能清理房间；排行榜数据完全不受影响。

## 11. 主要风险

| 风险 | 级别 | 对策 |
| --- | --- | --- |
| 发布时 Node 重启导致对局中断 | 已接受的 MVP 限制 | UI 明示断线，本局结束；以后再做续局 |
| Caddy reload 关闭 WebSocket | 可降低 | `stream_close_delay 5m` |
| 无背压导致消息堆积 | 必须处理 | 5 Hz 节流、检查 `bufferedAmount`、只保留最新状态 |
| 房间码被扫描 | 必须处理 | 30-bit 码、10 分钟 TTL、加入限流、房间上限 |
| 客户端伪造成绩 | 已接受的 MVP 限制 | 明示娱乐局，不写榜；以后需要时复用服务端重放 |
| Hono CORS 中间件影响 upgrade | 必须规避 | 独立 `/api/pk/v1`，握手只做 Origin guard |
| 半开连接占资源 | 必须处理 | ping/pong、空闲超时、连接总上限 |
| 共享 2 核机器在高并发下争用 | 待压测 | 初始 100 房间硬上限，必要时降至 50 |

## 12. 后续升级触发条件

只有出现以下需求时才升级架构：

| 触发条件 | 再引入 |
| --- | --- |
| 需要断线续局 | resume token + 15 秒 grace period |
| 需要 PK 成绩可信或上榜 | 服务端保存并重放输入事件 |
| 需要多 Node 实例 | Redis 房间状态 / pub-sub + sticky session |
| 需要随机匹配 | 等待队列、超时和匹配策略 |
| 需要大规模观战 | 单独 fan-out 层和更严格背压 |
| 需要语音或 P2P | WebRTC + STUN/TURN |

在这些条件出现前，保持单进程、内存房间和娱乐局。

## 13. 置信度说明

- **HIGH**：来自当前代码、当前生产只读数据、版本化官方文档或标准。
- **MEDIUM**：基于协议预算或架构推导，必须用生产压测确认。
- 本文没有依赖 LOW 置信度的关键结论。

## 14. 来源

### Tier 1：官方文档与标准（HIGH）

1. [Hono WebSocket Helper](https://hono.dev/docs/helpers/websocket)
   Node 使用 `@hono/node-server` + `ws`；`@hono/node-ws` 已弃用；注意修改响应头的中间件。
2. [Hono Node Server 官方仓库](https://github.com/honojs/node-server#websocket)
   `WebSocketServer({ noServer: true })` 和 `serve({ websocket })` 的准确接法。
3. [Caddy reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)
   自动 WebSocket upgrade、双向隧道、reload 行为和 `stream_close_delay`。
4. [`ws` 官方仓库](https://github.com/websockets/ws)
   ping/pong 心跳和断链检测。
5. [`ws` WebSocketServer API](https://github.com/websockets/ws/blob/master/doc/ws.md)
   `maxPayload`、`noServer`、`perMessageDeflate` 等参数。
6. [RFC 6455 — The WebSocket Protocol](https://datatracker.ietf.org/doc/html/rfc6455)
   Origin、Close、Ping、Pong 和握手标准。
7. [MDN WebSocket API](https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API)
   浏览器双向通信、兼容性和无自动背压限制。
8. [MDN `WebSocket.bufferedAmount`](https://developer.mozilla.org/en-US/docs/Web/API/WebSocket/bufferedAmount)
   浏览器待发送缓冲字节数。
9. [OWASP WebSocket Security Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/WebSocket_Security_Cheat_Sheet.html)
   WSS、Origin allowlist、消息校验、限流、心跳和安全日志。
10. [Node.js 20 `crypto.randomInt`](https://nodejs.org/docs/latest-v20.x/api/crypto.html#cryptorandomintmin-max-callback)
    加密随机整数并避免模偏差。
11. [Next.js Static Exports](https://nextjs.org/docs/app/guides/static-exports)
    静态导出边界、Client Component 和动态路由要求。
12. [腾讯云轻量应用服务器计费概述](https://cloud.tencent.com/document/product/1207/44368)
    套餐流量包只统计实例公网出流量。

### 当前项目真理源（HIGH）

- `README.md`
- `docs/MAINTAINER_GUIDE.md`
- `package.json`
- `server/leaderboard/index.ts`
- `server/leaderboard/app.ts`
- `server/leaderboard/runtime-package.json`
- `src/app/play/[city]/page.tsx`
- `src/app/play/[city]/layout.tsx`
- `src/components/TypingGame.tsx`
- `src/lib/typing-engine.ts`
- `src/lib/leaderboard-types.ts`
- `/Users/jimmymacmini/ops-hub/deploy/subway-typing/Caddyfile`
- `/Users/jimmymacmini/ops-hub/deploy/subway-typing/subway-typing-leaderboard.service`
- `/Users/jimmymacmini/ops-hub/deploy/subway-typing/deploy.sh`

### 生产只读快照（HIGH，2026-07-17）

- 腾讯云 `43.131.233.151`：CPU、内存、磁盘、systemd、sidecar RSS/FD、健康接口。
- Netdata `net.eth0`：近 24 小时、7 天、10 天平均出网及一分钟区间峰值。

## 15. 本地实施结果

已实现：

- `src/app/pk/[city]`：14 城静态联机大厅、创建/加入、双方准备、倒计时和错误恢复。
- `src/lib/pk-types.ts` / `pk-client.ts`：共享协议、WebSocket 地址和浏览器发送保护。
- `server/pk`：协议校验、Origin allowlist、1:1 内存房间、TTL、限流、进度转发和统一结算。
- `server/leaderboard/index.ts`：现有 sidecar 接入 `ws`、4 KiB 帧上限、禁用压缩和 ping/pong 心跳。
- `TypingGame` / `MetroMap`：服务端开始键、输入方式覆盖、5 Hz 进度快照、对手进度条、沿真实轨道平滑移动的半透明幽灵车、离屏方向/站距提示和 PK 结果卡。
- 首页将“联机对战”与自由模式、限时挑战并列为三个同级入口；娱乐局不创建排位局、不写 SQLite、不触发排行榜。
- 自由模式与限时挑战共用新的选线面板，城市和线路在同一界面选择；切换城市会保存偏好并加载该城线路。
- PK 创建房间表单把比赛城市与比赛线路并排选择，切换城市时自动切到新城市的首条线路。
- 房主复制邀请时同时复制可点击的 `/pk/{city}/?code={roomCode}` URL 和纯配对码；好友打开链接后只显示加入流程并自动填入配对码，保留手动输入旧邀请码的兼容入口。
- 配对码和复制邀请按钮提供手型指针、hover、按压与键盘焦点反馈；复制成功或失败通过右上通知浮层反馈，成功态同步更新按钮文案并在 3 秒后恢复。
- 房主创建配对码后显示 10 分钟实时有效期倒计时；剩余时长由服务端 `room_created.expiresInMs` 下发，归零后立即结束本次等待并提示重新配对。
- PK 等待页把路线规则、配对码、复制邀请和有效期重组为居中的对称信息区；桌面端复制与有效期等宽排列，窄屏改为单列。
- PK 结算不再沿用单机等级作为视觉中心；首屏直接显示「你赢了 / 你输了 / 平局」、判胜差距，并排对照双方总分、WPM、准确率和到站数。

本地验证：

- PK 状态机与真实 WebSocket 集成测试：8/8 通过。
- 幽灵车旅程坐标测试：3/3 通过，覆盖首站、站间插值和异常比例钳制。
- `npx tsc --noEmit`、目标文件 ESLint、`npm run build`、`npm run build:leaderboard` 通过。
- 两个独立浏览器页面完成真实 60 秒流程：配对 → 双方准备 → 同步开跑 → 对手进度到达另一端 → 双端同一平局 → 双方离开后健康接口为 `rooms=0`、`connections=0`。
- 双浏览器画面验证覆盖同屏双车追逐，以及对手离开地图安全视口后切换为方向箭头和领先/落后站距。
- 两个浏览器控制台均无 error/warning。

生产发布（2026-07-17）：

- 正式部署脚本已更新并 reload 生产 Caddy，将 `/api/pk/v1/*` 反向代理到现有 sidecar。
- 已上传静态文件与 sidecar 包，重启 `subway-typing-leaderboard.service`；服务与 Caddy 均为 active。
- 公网首页、排行榜健康接口、PK 健康接口、持久化统计接口与 WSS 握手均通过冒烟测试。
- `/api/pk/v1/stats` 提供实时、今日、近 7 天与累计使用量；聚合数据写入现有 SQLite，不保存原始 IP、昵称、成绩或输入内容。
- 尚未执行生产压测；继续保持 100 房间 / 200 连接硬上限。
