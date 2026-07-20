/* 快速匹配本地端到端冒烟：两个真实 WebSocket 客户端打一局完整比赛，
   再覆盖「一人准备一人超时自动重排」和「取消排队」。 */
import { WebSocket } from "ws";

const WS_URL = process.env.PK_WS_URL ?? "ws://localhost:4320/api/pk/v1/ws";
const ORIGIN = process.env.PK_ORIGIN ?? "http://localhost:3001";
const STATS_URL =
  process.env.PK_STATS_URL ?? "http://localhost:4320/api/pk/v1/stats";

let failures = 0;
function check(label, cond, extra = "") {
  if (cond) console.log(`  ✔ ${label}`);
  else {
    failures += 1;
    console.error(`  ✘ ${label} ${extra}`);
  }
}

function openClient(name) {
  const socket = new WebSocket(WS_URL, { origin: ORIGIN });
  const client = {
    name,
    socket,
    messages: [],
    consumed: new Set(),
    waiters: [],
    last(type) {
      return [...this.messages].reverse().find((m) => m.type === type);
    },
    next(type, timeoutMs = 10_000) {
      return this.nextAny([type], timeoutMs);
    },
    nextAny(types, timeoutMs = 10_000) {
      const existing = this.messages.find(
        (m) => types.includes(m.type) && !this.consumed.has(m)
      );
      if (existing) {
        this.consumed.add(existing);
        return Promise.resolve(existing);
      }
      return new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error(`${name} 等待 ${types.join("/")} 超时`)),
          timeoutMs
        );
        this.waiters.push({ types, resolve, timer });
      });
    },
    send(message) {
      socket.send(JSON.stringify(message));
    },
  };
  socket.on("message", (raw) => {
    const message = JSON.parse(raw.toString());
    client.messages.push(message);
    const waiter = client.waiters.find(
      (w) => (w.types ?? [w.type]).includes(message.type)
    );
    if (waiter) {
      clearTimeout(waiter.timer);
      client.waiters.splice(client.waiters.indexOf(waiter), 1);
      client.consumed.add(message);
      waiter.resolve(message);
    }
  });
  return new Promise((resolve, reject) => {
    socket.once("open", () => resolve(client));
    socket.once("error", reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fullMatch() {
  console.log("场景 1：两名玩家完整快速匹配对局");
  const a = await openClient("A");
  const b = await openClient("B");

  a.send({ type: "join_queue", nickname: "甲方车长", inputMethod: "quanpin" });
  const aJoined = await a.next("queue_joined");
  check("A 入队成功", Boolean(aJoined.ticketId));
  check("A 看到队列 1 人", aJoined.queuedPlayers === 1);

  const aFound = a.next("match_found");
  const bFound = b.next("match_found");
  b.send({ type: "join_queue", nickname: "乙方乘客", inputMethod: "quanpin" });
  const [fa, fb] = await Promise.all([aFound, bFound]);
  check("双方 matchId 相同", fa.matchId === fb.matchId);
  check("双方配置相同", JSON.stringify(fa.config) === JSON.stringify(fb.config));
  check(
    "角色互补",
    [fa.role, fb.role].sort().join(",") === "guest,host"
  );
  check(
    "配置为全拼 60 秒",
    fa.config.inputMethod === "quanpin" && fa.config.durationSeconds === 60
  );
  check("看到对手昵称", fa.peerNickname === "乙方乘客" && fb.peerNickname === "甲方车长");
  console.log(
    `    随机路线：${fa.config.city} / ${fa.config.lineId}，准备确认 ${fa.readyExpiresInMs}ms`
  );

  const aStart = a.next("start");
  const bStart = b.next("start");
  a.send({ type: "ready" });
  b.send({ type: "ready" });
  const [sa, sb] = await Promise.all([aStart, bStart]);
  check("start 与 match_found 同一 matchId", sa.matchId === fa.matchId && sb.matchId === fa.matchId);

  // 服务端 3 秒倒计时结束后才进入 playing，期间 progress 会被拒
  await sleep(3_200);

  const bProgress = b.next("peer_progress");
  a.send({
    type: "progress",
    seq: 1,
    stationsCompleted: 1,
    currentStationIndex: 1,
    currentTargetTyped: 2,
    currentTargetTotal: 6,
    wpm: 200,
    accuracy: 97,
  });
  check("B 收到 A 的进度转发", (await bProgress).peerNickname === "甲方车长");

  const aResult = a.next("match_result");
  const bResult = b.next("match_result");
  // 故意上报假 score，服务端应重算为 round(200 * 0.97^2) = 188
  a.send({ type: "finish", score: 999999, wpm: 200, accuracy: 97, stationsCompleted: 5 });
  b.send({ type: "finish", score: 1, wpm: 150, accuracy: 90, stationsCompleted: 4 });
  const [ra, rb] = await Promise.all([aResult, bResult]);
  check("两端结算一致", JSON.stringify(ra) === JSON.stringify(rb));
  const hostResult = ra.results.host;
  check(
    "服务端重算 score=188（不信客户端 999999）",
    hostResult.score === 188 && hostResult.wpm === 200,
    `实际 score=${hostResult.score}`
  );
  check("胜者为 host（A）", ra.winner === "host");

  a.socket.close();
  b.socket.close();
  await sleep(300);
}

async function readyTimeoutRequeue() {
  console.log("场景 2：一人准备一人超时，守约者自动重排");
  const c = await openClient("C");
  const d = await openClient("D");
  const cFound = c.next("match_found");
  const dFound = d.next("match_found");
  c.send({ type: "join_queue", nickname: "守约玩家", inputMethod: "quanpin" });
  d.send({ type: "join_queue", nickname: "挂机玩家", inputMethod: "quanpin" });
  await Promise.all([cFound, dFound]);
  // 两人入队处理顺序不定：先入队者历史里可能留着一条未消费的 queue_joined，先排空，
  // 保证后面的「重排收到新 queue_joined」断言针对的是新 ticket
  for (const client of [c, d]) {
    const stale = client.messages.find(
      (m) => m.type === "queue_joined" && !client.consumed.has(m)
    );
    if (stale) client.consumed.add(stale);
  }

  c.send({ type: "ready" });
  const cCancelled = await c.next("match_cancelled", 30_000);
  const dCancelled = await d.next("match_cancelled", 30_000);
  check(
    "守约者 C 被重排",
    cCancelled.reason === "peer_not_ready" && cCancelled.requeued === true
  );
  check(
    "挂机者 D 被移出",
    dCancelled.reason === "ready_timeout" && dCancelled.requeued === false
  );
  const cRejoined = await c.next("queue_joined", 5_000);
  check("C 重新入队并回到等待", Boolean(cRejoined.ticketId));

  // C 重排后 E 入队，应立刻配成新一局
  const e = await openClient("E");
  const cFound2 = c.next("match_found");
  const eFound = e.next("match_found");
  e.send({ type: "join_queue", nickname: "后来玩家", inputMethod: "quanpin" });
  const [fc2, fe2] = await Promise.all([cFound2, eFound]);
  check("重排的 C 与 E 立刻配成新对局", fc2.matchId === fe2.matchId);

  c.socket.close();
  d.socket.close();
  e.socket.close();
  await sleep(300);
}

async function cancelQueue() {
  console.log("场景 3：取消排队与非全拼拒绝");
  const f = await openClient("F");
  f.send({ type: "join_queue", nickname: "临时玩家", inputMethod: "quanpin" });
  await f.next("queue_joined");
  f.send({ type: "cancel_queue" });
  await f.next("queue_status");
  check("取消排队收到 queue_status 确认", true);

  f.send({ type: "join_queue", nickname: "临时玩家", inputMethod: "shuangpin" });
  const err = await f.next("error");
  check(
    "双拼入队被拒（可恢复）",
    err.code === "unsupported_input_method" && err.recoverable === true
  );
  f.socket.close();
  await sleep(300);
}

async function fetchStats() {
  const res = await fetch(STATS_URL);
  return res.json();
}

async function statsCheck(before) {
  console.log("场景 4：统计接口");
  const stats = await fetchStats();
  check("live.queuedPlayers 字段存在", typeof stats.live.queuedPlayers === "number");
  const quickDelta = stats.quick.today.queueJoined - before.quick.today.queueJoined;
  const foundDelta = stats.quick.today.matchesFound - before.quick.today.matchesFound;
  check("本次运行 queueJoined +6", quickDelta >= 6, `实际 +${quickDelta}`);
  check("本次运行 matchesFound +2", foundDelta >= 2);
  check("quick.today.matchesStarted >= 1", stats.quick.today.matchesStarted >= 1);
  check("quick.today.matchesCompleted >= 1", stats.quick.today.matchesCompleted >= 1);
  check("quick.today.readyTimedOut >= 1", stats.quick.today.readyTimedOut >= 1);
  check("quick.today.queueCancelled >= 1", stats.quick.today.queueCancelled >= 1);
  check("等待时长有样本且有桶", stats.quick.today.waitCount >= 2 && Object.values(stats.quick.today.waitBuckets).some((n) => n > 0));
  check(
    "invite 计数未被快速匹配污染",
    stats.today.roomsCreated === before.today.roomsCreated &&
      stats.today.roomsPaired === before.today.roomsPaired &&
      stats.today.matchesStarted === before.today.matchesStarted &&
      stats.today.matchesCompleted === before.today.matchesCompleted
  );
  check("对局结束后 live 归零", stats.live.rooms === 0 && stats.live.queuedPlayers === 0 && stats.live.matchedReadyRooms === 0);
}

try {
  const before = await fetchStats();
  await fullMatch();
  await readyTimeoutRequeue();
  await cancelQueue();
  await sleep(500);
  await statsCheck(before);
} catch (error) {
  failures += 1;
  console.error("执行异常：", error);
}
console.log(failures === 0 ? "\n全部通过 ✅" : `\n${failures} 项失败 ❌`);
process.exit(failures === 0 ? 0 : 1);
