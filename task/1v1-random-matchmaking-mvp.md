# 1:1 随机匹配 PK MVP 方案

更新日期：2026-07-17
状态：已实施（P0–P2 完成，本地双客户端实测通过）
前置能力：现有配对码 1:1 PK 已上线
关联文档：[1v1 配对码 PK MVP](./1v1-pair-code-pk-mvp.md)

## 1. 结论

- **[HIGH] 可以在当前架构上实现，不需要新服务器、Redis 或第三方匹配服务。**
- **[HIGH] 现有双方准备、3 秒倒计时、实时双车、60 秒比赛和统一结算可以原样复用。** 新功能的核心是增加一层“等待队列 → 自动配对 → 服务端随机路线”状态机。
- **[HIGH] 第一版应保留配对码好友对战。** 随机匹配依赖同时在线人数，早期队列可能长时间没有第二个人，邀请码是必要兜底。
- **[HIGH] 快速匹配第一版建议统一使用全拼。** 若按全拼、汉字和六套双拼拆成八个兼容队列，当前流量会被严重分散；混用输入方式又无法公平比较按键速度。
- **[MEDIUM] 当前 100 房间 / 200 连接上限足以承接 MVP。** 等待玩家只有心跳流量，真正的风险是匹配流动性、挂机和陌生人伪造成绩，而不是带宽。

一句话方案：

> 在现有 WebSocket sidecar 中增加一个全拼 FIFO 等待队列；两名玩家匹配后，由服务端随机选择同一座城市和同一条合格线路，双方在 20 秒内确认准备，再进入现有 PK 对局。

## 2. 产品范围

### 2.1 用户入口

联机页面保留两个同级入口：

1. **快速匹配**
   - 不输入配对码；
   - 进入公共等待队列；
   - 服务端自动寻找对手；
   - 随机城市、随机线路；
   - 初版统一全拼。
2. **好友对战**
   - 保留当前创建邀请码、复制链接和输入邀请码流程；
   - 继续支持全拼、汉字及六套双拼；
   - 房主继续选择城市和线路。

首页的“联机对战”入口不需要再增加第四个按钮；进入联机页后选择快速匹配或好友对战。

### 2.2 快速匹配流程

```text
输入昵称
  ↓
点击“开始匹配”
  ↓
WebSocket 连接并加入公共队列
  ↓
等待另一名全拼玩家
  ↓
服务端原子配对两名玩家
  ↓
服务端随机城市和合格线路
  ↓
展示对手、路线和 20 秒准备倒计时
  ↓
双方点击“我准备好了”
  ↓
现有 3 秒同步倒计时
  ↓
现有 60 秒 PK、双车和结算
```

### 2.3 MVP 固定规则

| 项目 | 决定 |
| --- | --- |
| 人数 | 只允许 1:1 |
| 匹配方式 | 单一公共 FIFO 队列 |
| 输入方式 | 快速匹配统一全拼 |
| 城市 | 从当前 14 城中随机 |
| 线路 | 从随机城市的合格线路中随机 |
| 时长 | 60 秒上限；完成全线可提前结束 |
| 准备确认 | 匹配成功后 20 秒 |
| 开始方式 | 双方准备后复用现有 3 秒倒计时 |
| 断线 | 排队时移出队列；对局中断线则本局结束 |
| 排行榜 | 不写入，继续作为娱乐局 |
| 持久化 | 队列和房间都只存在单进程内存中 |

### 2.4 明确不做

- 技能分、段位或 ELO 匹配；
- 跨输入方式对战；
- 地区或网络延迟分区；
- 三人以上房间；
- 断线续局；
- 随机匹配排行榜；
- 多实例队列同步；
- Redis、Open Match、GameLift 或独立匹配微服务；
- 用户离开页面后推送“找到对手”；
- 自动用机器人填补真人；
- 服务端逐键重放级别的完整反作弊。

## 3. 流量与等待时间判断

随机匹配能否“好用”，取决于同一时刻是否有第二名玩家进入队列。

调研时生产统计为：

| 指标 | 值 |
| --- | ---: |
| 近似独立玩家 | 5 |
| 进入房间 | 8 |
| 创建房间 | 5 |
| 成功配对 | 3 |
| 开始比赛 | 2 |
| 完成比赛 | 1 |

这些数据包含开发和验收测试，样本太小，不能用于推断正式匹配需求。

在“玩家到达近似服从泊松过程”的简化模型下：

| 快速匹配玩家到达速度 | 首位等待者的中位等待时间 |
| --- | ---: |
| 每 10 分钟 1 人 | 约 6.9 分钟 |
| 每 5 分钟 1 人 | 约 3.5 分钟 |
| 每分钟 1 人 | 约 42 秒 |
| 每分钟 2 人 | 约 21 秒 |

若希望中位等待不超过 30 秒，大约需要每小时 80 名进入快速匹配的玩家。该模型只用于说明数量级，不作为产品承诺。

因此第一版必须：

- 保留好友邀请码；
- 显示真实已等待时间，不承诺预计等待时间；
- 等待 15–20 秒后提示“暂时没有对手，可改用好友对战”；
- 记录等待时长分布，以真实数据决定后续是否增加输入方式队列。

## 4. 随机路线规则

### 4.1 为什么不能直接随机全部线路

当前共有 14 个城市、184 条线路，但线路长度从 4 站到 56 站不等。

若在全部线路中直接等概率抽取：

- 线路较多的北京、广州和上海会比石家庄更常出现；
- 4–6 站线路可能很快打完整线，与“60 秒 PK”的预期不一致；
- 虽然双方路线相同，胜负仍公平，但比赛节奏不稳定。

### 4.2 推荐算法

1. 从包含合格线路的 14 个城市中等概率选择一个城市；
2. 从该城市合格线路中等概率选择一条；
3. 使用 Node `crypto.randomInt()` 生成无模偏差随机索引；
4. 将服务端生成的完整 `PkRoomConfig` 同时下发给双方。

这样每座城市的出现概率一致，不会因为线路数量多而天然占优。

### 4.3 合格线路

建议以“全拼目标字符总数”而不是站数作为门槛：

```text
eligible = 全线所有站名的全拼目标字符数之和 >= 240
```

按当前数据计算：

- 约 95 条线路符合；
- 14 个城市均至少保留 1 条线路；
- 仍有足够路线多样性；
- 可减少十几秒就打完整条线的极短对局。

线路数据更新时，合格列表应在服务启动时由 canonical 城市数据重新计算，不维护手写白名单。

## 5. 服务端状态机

### 5.1 队列状态

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> queued: 开始匹配
    queued --> matched: 找到兼容玩家
    queued --> idle: 主动取消 / 超时 / 断线
    matched --> ready_check: 下发随机路线
    ready_check --> countdown: 双方准备
    ready_check --> queued: 对手未准备，已准备者重排
    ready_check --> idle: 本人未准备 / 主动退出 / 断线
    countdown --> playing: 3 秒结束
    playing --> finished: 双方完成或到达比赛截止
    playing --> idle: 对手断线
    finished --> idle: 返回大厅
```

### 5.2 内存结构

建议在现有 `PkRoomManager` 中增加：

```ts
interface MatchmakingTicket {
  id: string;
  connection: Connection;
  nickname: string;
  inputMethod: "quanpin";
  joinedAt: number;
  expiresAt: number;
}

private readonly queue: MatchmakingTicket[] = [];
private readonly queuedByPeer = new Map<PkPeer, MatchmakingTicket>();
```

第一版最大只有 200 条连接，普通数组已经足够；无需为了理论复杂度增加堆、数据库或 Redis。

### 5.3 原子配对

当前只有一个 Node 进程，WebSocket 消息回调在事件循环中逐个执行。配对过程保持同步且不 `await`：

1. 校验连接尚未在队列或房间；
2. 清除队首失效、断线或过期 Ticket；
3. 若有有效对手，同时从队列和索引删除两张 Ticket；
4. 立即生成一个内部房间；
5. 生成随机 `PkRoomConfig`；
6. 同时向双方发送 `match_found`；
7. 进入 20 秒准备确认。

只要配对过程不跨异步边界，单进程内不会把同一玩家配入两场比赛。

### 5.4 队列超时

建议：

| 项目 | 时间 |
| --- | ---: |
| 单次排队有效期 | 2 分钟 |
| 匹配成功后的准备确认 | 20 秒 |
| 现有比赛倒计时 | 3 秒 |
| 现有比赛上限 | 60 秒 |

排队满 2 分钟后：

- 不自动无限续期；
- 显示“暂时没有找到对手”；
- 提供“继续等待”和“好友对战”；
- 用户选择继续后创建新的 Ticket。

### 5.5 准备失败后的处理

| 情况 | 处理 |
| --- | --- |
| 双方都准备 | 正常进入倒计时 |
| A 准备、B 超时 | A 自动回到队首，B 移出 |
| 双方都未准备 | 两人都移出 |
| 一方主动退出 | 已准备的另一方回到队首 |
| 任一方断线 | 断线者清理；另一方若已准备则重排 |

重新入队时保留原始 `joinedAt` 或赋予前置优先级，避免守约玩家因对手挂机重复排到队尾。

## 6. 协议改动

### 6.1 客户端到服务端

在现有 `PkClientMessage` 中增加：

```ts
type PkClientMessage =
  | {
      type: "join_queue";
      nickname: string;
      inputMethod: "quanpin";
    }
  | { type: "cancel_queue" }
  | ExistingPkClientMessage;
```

不让客户端提交城市、线路或比赛配置；随机路线必须由服务端决定。

### 6.2 服务端到客户端

```ts
type PkServerMessage =
  | {
      type: "queue_joined";
      ticketId: string;
      joinedAt: number;
      expiresInMs: number;
      queuedPlayers: number;
    }
  | {
      type: "queue_status";
      queuedPlayers: number;
    }
  | {
      type: "match_found";
      role: PkRole;
      matchId: string;
      config: PkRoomConfig;
      peerNickname: string;
      readyExpiresInMs: number;
    }
  | {
      type: "match_cancelled";
      reason: "peer_left" | "peer_not_ready" | "ready_timeout";
      requeued: boolean;
    }
  | ExistingPkServerMessage;
```

`ready_state`、`start`、`peer_progress`、`match_result` 和 `peer_left` 继续复用。

## 7. 前端方案

### 7.1 联机菜单

昵称只输入一次，下面显示两个卡片：

```text
快速匹配
随机城市 · 随机线路 · 全拼
[开始匹配]

好友对战
创建邀请或输入朋友的配对码
[进入好友对战]
```

### 7.2 排队页面

建议文案与信息：

```text
正在寻找对手
已等待 00:18

匹配范围
全部城市 · 随机线路 · 全拼

当前 1 人等待

[取消匹配]
暂时没人？也可以邀请好友对战
```

排队页不需要保持地图动画，避免视觉过重。可以使用现有路线和列车语言做轻量“雷达/站台等车”动效。

### 7.3 匹配成功页面

匹配成功后才揭晓路线：

```text
匹配成功
北京 · 10号线

你                 对手
准备中             准备中

请在 00:20 内准备
[我准备好了]
```

双方准备后直接进入现有 3 秒倒计时，不再经过额外确认。

### 7.4 随机城市地图加载

当前 PK 页面存在一个必须先修复的适配点：

- `activeLine` 使用 `roomConfig.city` 查线路；
- 但 `TypingGame.cityPinyin` 仍传入 URL 中的 `city`；
- `mapScene` 也只按 URL 城市预加载。

随机匹配可能从 `/pk/shenzhen/` 抽到北京线路，因此必须改成：

```ts
const activeCity = roomConfig?.city ?? city;
```

并且：

- 按 `activeCity` 加载地图场景；
- 切换房间配置时清除旧城市场景；
- 将 `activeCity` 传给 `TypingGame.cityPinyin`；
- 地图未加载完成时继续使用现有降级路径，不阻塞准备和开始。

## 8. 陌生人对局的可信度

配对码模式主要用于朋友娱乐，随机匹配面对陌生人后，伪造成绩和挂机的感知会更强。

现有服务端会校验字段范围和站数范围，但最终 `score`、WPM、准确率和进度仍来自客户端。MVP 至少增加：

1. 不信任客户端 `score`，服务端重新计算：

   ```text
   score = round(wpm × (accuracy / 100)²)
   ```

2. 校验 `stationsCompleted` 和 `currentStationIndex` 单调不回退；
3. 记录服务端收到首条和末条进度的时间；
4. 限制不可能的瞬时跨站；
5. 结算页继续明确这是娱乐对局，不写排行榜；
6. 将异常局计入统计但不公开昵称或成绩。

这些规则只能拦截低成本伪造，不能提供排位级可信度。若未来随机 PK 要上榜，必须改为提交输入事件并在服务端重放。

## 9. 限流、清理与容量

### 9.1 新增限制

| 限制 | 建议值 |
| --- | ---: |
| 活跃 WebSocket | 沿用 200 |
| 活跃房间 | 沿用 100 |
| 等待队列 | 最大 100 |
| 单 IP 加入队列 | 30 次/分钟 |
| 同一连接 Ticket | 1 |
| 单次排队 TTL | 2 分钟 |
| 准备确认 | 20 秒 |

### 9.2 清理要求

以下动作都必须同步删除 `queue` 和 `queuedByPeer` 中的 Ticket：

- `cancel_queue`；
- WebSocket close/error；
- 排队超时；
- 匹配成功；
- 服务重启；
- 非法消息达到断开阈值；
- 连接进入邀请码房间。

`stats()` 和定时 sweep 可以顺便清理失效 Ticket，但断线和取消必须立即清理，不能只依赖轮询。

### 9.3 当前服务器判断

2026-07-17 只读快照：

| 指标 | 当前值 |
| --- | ---: |
| sidecar RSS | 约 77 MiB |
| sidecar 空闲 CPU | 接近 0% |
| 服务器可用内存 | 约 1.9 GiB |
| WebSocket 上限 | 200 |
| 房间上限 | 100 |
| 套餐峰值带宽 | 30 MB/s |
| 月流量 | 1600 GB |

等待连接仅有 30 秒心跳，网络影响很小。按当前 5 Hz 进度协议估算，即使 100 场同时运行，总流量也大约只有 0.3–0.5 MB/s，远低于带宽上限。

不要在没有压测的情况下提高 200 连接上限；共享服务器更可能先受到 CPU、内存和其他项目影响，而不是带宽限制。

## 10. 统计方案

现有 `/api/pk/v1/stats` 只能看到邀请码房间的建房、配对、开局和完赛，快速匹配需要单独统计。

### 10.1 实时字段

在 `live` 中增加：

```json
{
  "queuedPlayers": 0,
  "matchedReadyRooms": 0
}
```

### 10.2 每日聚合

建议增加：

| 字段 | 含义 |
| --- | --- |
| `quickQueueJoined` | 开始快速匹配次数 |
| `quickQueueCancelled` | 主动取消次数 |
| `quickQueueTimedOut` | 排队 2 分钟超时次数 |
| `quickMatchesFound` | 成功找到两人的次数 |
| `quickReadyTimedOut` | 匹配后未准备次数 |
| `quickMatchesStarted` | 快速匹配开局次数 |
| `quickMatchesCompleted` | 快速匹配完赛次数 |
| `quickWaitMsTotal` | 所有成功匹配的等待时长之和 |
| `quickWaitCount` | 成功等待样本数 |

为了在不保存原始记录的情况下观察分布，再增加固定桶：

```text
≤5 秒
6–15 秒
16–30 秒
31–60 秒
61–120 秒
```

这样可以计算：

- 平均等待；
- 近似中位等待区间；
- 排队转匹配率；
- 匹配转开局率；
- 开局转完赛率；
- 未准备和主动取消是否是主要流失点。

继续遵守现有隐私边界：不保存原始 IP、昵称、配对关系、路线成绩或输入内容。

## 11. 测试计划

### 11.1 Room manager 单元测试

- 第一个玩家入队后保持等待；
- 第二个兼容玩家进入后，两人只匹配一次；
- 服务端生成的城市和线路真实存在；
- 随机线路符合 240 字符门槛；
- 14 城都有候选线路；
- 已在房间、已在队列的连接不能重复入队；
- 取消和断线立即清理 Ticket；
- 过期 Ticket 不参与匹配；
- FIFO 顺序正确；
- 同一玩家不可能匹配自己；
- 双方收到完全相同的配置和 matchId；
- 只有双方准备才开始；
- 一人准备、一人超时后，守约玩家回到队首；
- 双方未准备则都离开；
- 队列满和连接满返回可恢复错误；
- shutdown 清理全部队列和房间。

### 11.2 协议测试

- `join_queue` 昵称和输入方式校验；
- 快速匹配拒绝汉字和双拼；
- `cancel_queue` 幂等；
- 未入队时取消不影响连接；
- 未匹配时发送 ready 被拒绝；
- 未准备状态下发送 progress/finish 被拒绝；
- 新增服务端消息能被客户端解析。

### 11.3 WebSocket 集成测试

1. A 加入队列；
2. B 加入队列；
3. 两端收到同一随机路线；
4. A、B 准备；
5. 两端收到同一 matchId；
6. 完成现有进度转发和结算；
7. 比赛结束后队列和房间回到 0；
8. 覆盖取消、断线、准备超时和自动重排；
9. 验证邀请码房间不受影响。

### 11.4 浏览器验收

- 两个独立页面完成快速匹配；
- 不输入配对码即可匹配；
- 匹配后路线才揭晓；
- 随机到非 URL 城市时地图和线路正确；
- 准备倒计时准确；
- 对手未准备时守约玩家自动重排；
- 排队取消后连接和计数清理；
- 快速匹配完成后可再次匹配或切换好友对战；
- 桌面和移动端布局；
- 日间、夜间主题；
- 邀请码完整流程回归；
- 快速匹配不产生排行榜记录。

## 12. 实施顺序

### P0：服务端队列

- 扩展共享消息类型和协议解析；
- 增加 Ticket 队列和连接索引；
- 实现加入、取消、超时、断线清理；
- 实现同步原子配对；
- 实现服务端随机路线；
- 实现 20 秒准备与自动重排；
- 增加单元和 WebSocket 集成测试。

### P1：前端闭环

- 联机页增加快速匹配入口；
- 实现排队、取消、匹配成功和准备倒计时 UI；
- 修复 `roomConfig.city` 地图加载；
- 接入现有倒计时、TypingGame 和结算；
- 保留好友邀请码入口。

### P2：基础防护与统计

- 服务端重算 score；
- 校验进度单调和明显异常跳站；
- 增加实时队列计数；
- 增加快速匹配每日聚合和等待时长桶；
- 更新 README、维护指南与统计说明。

### P3：验证和发布

- 跑完整测试、类型检查、lint 和生产构建；
- 本地双浏览器跑真实匹配；
- 模拟准备超时和断线重排；
- 做 50、100 场连接压测；
- 通过唯一 ops-hub 发布脚本上线；
- 验证 HTTPS、WSS、统计、服务状态与数据库完整性。

## 13. 完成标准

必须同时满足：

1. 两个陌生浏览器不输入配对码即可自动匹配；
2. 双方收到同一个服务端随机城市、线路和 matchId；
3. 随机范围覆盖 14 城，且不会抽到过短线路；
4. 双方 20 秒内准备后进入现有 3 秒倒计时；
5. 一方不准备或断线时，守约玩家能自动重新排队；
6. 比赛中双车、进度和结算与邀请码模式一致；
7. 快速匹配和好友对战互不影响；
8. 排队、取消、超时、匹配、开局和完赛可分别统计；
9. 对局不写排行榜；
10. 结束后无遗留 Ticket、房间、定时器或连接。

## 14. 后续升级触发条件

| 真实数据或需求 | 后续升级 |
| --- | --- |
| 快速匹配中位等待稳定低于 30 秒 | 开放按当前输入方式分池 |
| 双拼玩家数量足够 | 按具体双拼方案建立兼容池 |
| 需要按水平匹配 | 增加隐藏技能分和逐步放宽区间 |
| 经常遇到挂机 | 增加短期冷却和连续未准备惩罚 |
| 需要可信 PK 排名 | 提交并服务端重放输入事件 |
| 需要多 Node 实例 | Redis 有序队列、原子弹出和 pub/sub |
| 需要跨区域低延迟 | 独立匹配服务和区域延迟池 |

在这些条件出现前，保持单进程、单队列、全拼和娱乐局。

## 15. 置信度

- **HIGH**：来自当前生产代码、当前城市数据、生产只读指标或官方文档。
- **MEDIUM**：来自带宽预算、到达模型或尚未压测的容量推导。
- 本方案不依赖 LOW 置信度结论。

## 16. 参考资料

### 当前项目

- `server/pk/room-manager.ts`
- `server/pk/protocol.ts`
- `server/pk/app.ts`
- `src/lib/pk-types.ts`
- `src/lib/pk-client.ts`
- `src/app/pk/[city]/page.tsx`
- `src/components/TypingGame.tsx`
- `README.md`
- `docs/MAINTAINER_GUIDE.md`
- `task/1v1-pair-code-pk-mvp.md`

### 官方资料

1. [Open Match：Matchmaking using Open Match](https://open-match.dev/site/docs/guides/matchmaker/)
2. [Open Match：Build your own Match Function](https://open-match.dev/site/docs/tutorials/matchmaker101/matchfunction/)
3. [AWS GameLift FlexMatch matchmaking process](https://docs.aws.amazon.com/gameliftservers/latest/flexmatchguide/gamelift-match-howitworks.html)
4. [AWS GameLift：Request player acceptance](https://docs.aws.amazon.com/gamelift/latest/flexmatchguide/match-client-accept.html)
5. [`ws`：How to detect and close broken connections](https://github.com/websockets/ws#how-to-detect-and-close-broken-connections)
6. [Node.js：Don’t block the Event Loop](https://nodejs.org/en/learn/asynchronous-work/dont-block-the-event-loop)
7. [Node.js `crypto.randomInt`](https://nodejs.org/api/crypto.html#cryptorandomintmin-max-callback)
8. [Redis：Matchmaking and game session state](https://redis.io/tutorials/matchmaking-and-game-session-state-with-redis/)
9. [RFC 6455：The WebSocket Protocol](https://datatracker.ietf.org/doc/html/rfc6455)
