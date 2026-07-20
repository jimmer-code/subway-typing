import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CITY_ORDER, getLineData } from "../../src/lib/metro-data";
import {
  PK_DURATION_SECONDS,
  type PkRoomConfig,
  type PkServerMessage,
} from "../../src/lib/pk-types";
import { getStationTarget } from "../../src/lib/typing-engine";
import { inputMethodIsAvailable } from "../../src/lib/input-method";
import {
  buildQuickRoutePool,
  QUICK_ROUTE_MIN_CHARS,
} from "./random-route";
import {
  PkRoomManager,
  type PkPeer,
  type PkUsageRecorder,
} from "./room-manager";

const config: PkRoomConfig = {
  city: "shenzhen",
  lineId: "1",
  inputMethod: "quanpin",
  shuangpinScheme: "xiaohe",
  durationSeconds: PK_DURATION_SECONDS,
};

class FakePeer implements PkPeer {
  readyState = 1;
  sent: PkServerMessage[] = [];
  closed?: { code?: number; reason?: string };

  send(data: string): void {
    this.sent.push(JSON.parse(data) as PkServerMessage);
  }

  close(code?: number, reason?: string): void {
    this.readyState = 3;
    this.closed = { code, reason };
  }

  latest<T extends PkServerMessage["type"]>(
    type: T
  ): Extract<PkServerMessage, { type: T }> | undefined {
    return [...this.sent]
      .reverse()
      .find(
        (message): message is Extract<PkServerMessage, { type: T }> =>
          message.type === type
      );
  }
}

class FakeUsageRecorder implements PkUsageRecorder {
  events: string[] = [];

  recordRoomCreated(playerKey: string): void {
    this.events.push(`roomCreated:${playerKey}`);
  }

  recordRoomPaired(playerKey: string): void {
    this.events.push(`roomPaired:${playerKey}`);
  }

  recordMatchStarted(): void {
    this.events.push("matchStarted");
  }

  recordMatchCompleted(): void {
    this.events.push("matchCompleted");
  }

  recordQuickQueueJoined(playerKey: string): void {
    this.events.push(`quickQueueJoined:${playerKey}`);
  }

  recordQuickQueueCancelled(): void {
    this.events.push("quickQueueCancelled");
  }

  recordQuickQueueTimedOut(): void {
    this.events.push("quickQueueTimedOut");
  }

  recordQuickMatchFound(waitMs: number): void {
    this.events.push(`quickMatchFound:${waitMs}`);
  }

  recordQuickReadyTimedOut(): void {
    this.events.push("quickReadyTimedOut");
  }

  recordQuickMatchStarted(): void {
    this.events.push("quickMatchStarted");
  }

  recordQuickMatchCompleted(): void {
    this.events.push("quickMatchCompleted");
  }
}

function send(
  manager: PkRoomManager,
  peer: FakePeer,
  message: Record<string, unknown>
) {
  manager.receive(peer, JSON.stringify(message));
}

function setup(options: ConstructorParameters<typeof PkRoomManager>[0] = {}) {
  const manager = new PkRoomManager({
    codeGenerator: () => "ABC234",
    countdownMs: 0,
    disableRateLimits: true,
    disableSweep: true,
    ...options,
  });
  const host = new FakePeer();
  const guest = new FakePeer();
  assert.equal(manager.connect(host, "host-ip"), true);
  assert.equal(manager.connect(guest, "guest-ip"), true);
  return { manager, host, guest };
}

describe("PK room manager", () => {
  it("runs a complete 1:1 match and sends the same result to both players", () => {
    const usageRecorder = new FakeUsageRecorder();
    const { manager, host, guest } = setup({ usageRecorder });

    send(manager, host, {
      type: "create_room",
      nickname: "深圳车长",
      config,
    });
    assert.equal(host.latest("room_created")?.roomCode, "ABC234");
    assert.equal(host.latest("room_created")?.expiresInMs, 10 * 60_000);

    send(manager, guest, {
      type: "join_room",
      nickname: "广州乘客",
      roomCode: "abc234",
    });
    assert.equal(guest.latest("room_joined")?.peerNickname, "深圳车长");
    assert.equal(host.latest("peer_joined")?.peerNickname, "广州乘客");

    send(manager, host, { type: "ready" });
    send(manager, guest, { type: "ready" });
    assert.equal(host.latest("start")?.countdownMs, 0);
    assert.equal(guest.latest("start")?.matchId, host.latest("start")?.matchId);

    send(manager, host, {
      type: "progress",
      seq: 1,
      stationsCompleted: 2,
      currentStationIndex: 2,
      currentTargetTyped: 3,
      currentTargetTotal: 8,
      wpm: 260,
      accuracy: 98.5,
    });
    assert.equal(guest.latest("peer_progress")?.stationsCompleted, 2);
    assert.equal(guest.latest("peer_progress")?.peerNickname, "深圳车长");

    send(manager, host, {
      type: "finish",
      score: 252,
      wpm: 260,
      accuracy: 98.5,
      stationsCompleted: 9,
    });
    send(manager, guest, {
      type: "finish",
      score: 199,
      wpm: 220,
      accuracy: 95,
      stationsCompleted: 8,
    });

    const hostResult = host.latest("match_result");
    const guestResult = guest.latest("match_result");
    assert.ok(hostResult);
    assert.deepEqual(guestResult, hostResult);
    assert.equal(hostResult.winner, "host");
    assert.deepEqual(hostResult.results.guest, {
      score: 199,
      wpm: 220,
      accuracy: 95,
      stationsCompleted: 8,
    });
    assert.deepEqual(usageRecorder.events, [
      "roomCreated:host-ip",
      "roomPaired:guest-ip",
      "matchStarted",
      "matchCompleted",
    ]);
  });

  it("rejects unknown lines without consuming a room slot", () => {
    const { manager, host } = setup();
    send(manager, host, {
      type: "create_room",
      nickname: "测试玩家",
      config: { ...config, lineId: "not-a-line" },
    });

    assert.equal(host.latest("error")?.code, "invalid_line");
    assert.equal(manager.stats().rooms, 0);
  });

  it("notifies the remaining player when an opponent disconnects", () => {
    const { manager, host, guest } = setup();
    send(manager, host, {
      type: "create_room",
      nickname: "房主玩家",
      config,
    });
    send(manager, guest, {
      type: "join_room",
      nickname: "加入玩家",
      roomCode: "ABC234",
    });

    manager.disconnect(guest);

    assert.equal(host.latest("peer_left")?.message, "对手已离开，本局已结束");
    assert.equal(manager.stats().rooms, 0);
    assert.equal(manager.stats().connections, 1);
  });

  it("expires an unjoined room and makes its code unusable", () => {
    let now = 10_000;
    const { manager, host, guest } = setup({ now: () => now });
    send(manager, host, {
      type: "create_room",
      nickname: "等待玩家",
      config,
    });

    now += 10 * 60_000 + 1;
    manager.sweepExpiredRooms();
    assert.equal(host.latest("peer_left")?.message, "房间已过期，请重新配对");
    assert.equal(manager.stats().rooms, 0);

    send(manager, guest, {
      type: "join_room",
      nickname: "迟到玩家",
      roomCode: "ABC234",
    });
    assert.equal(guest.latest("error")?.code, "room_not_found");
  });

  it("closes both idle connections after the finished-room retention window", () => {
    let now = 20_000;
    const { manager, host, guest } = setup({ now: () => now });
    send(manager, host, {
      type: "create_room",
      nickname: "结算房主",
      config,
    });
    send(manager, guest, {
      type: "join_room",
      nickname: "结算乘客",
      roomCode: "ABC234",
    });
    send(manager, host, { type: "ready" });
    send(manager, guest, { type: "ready" });
    const result = {
      type: "finish",
      score: 100,
      wpm: 100,
      accuracy: 100,
      stationsCompleted: 2,
    };
    send(manager, host, result);
    send(manager, guest, result);
    assert.equal(manager.stats().connections, 2);

    now += 2 * 60_000 + 1;
    manager.sweepExpiredRooms();

    assert.equal(manager.stats().rooms, 0);
    assert.equal(manager.stats().connections, 0);
    assert.equal(host.closed?.code, 1000);
    assert.equal(guest.closed?.code, 1000);
  });

  it("rejects malformed messages and closes repeat offenders", () => {
    const { manager, host } = setup();
    manager.receive(host, "{");
    manager.receive(host, "{}");
    manager.receive(host, JSON.stringify({ type: "mystery" }));

    assert.equal(host.latest("error")?.code, "unknown_message");
    assert.equal(host.closed?.code, 1008);
    assert.equal(manager.stats().connections, 1);
  });
});

function quickSetup(
  options: ConstructorParameters<typeof PkRoomManager>[0] = {}
) {
  const manager = new PkRoomManager({
    codeGenerator: () => "ABC234",
    countdownMs: 0,
    disableRateLimits: true,
    disableSweep: true,
    routePicker: () => config,
    ...options,
  });
  const first = new FakePeer();
  const second = new FakePeer();
  assert.equal(manager.connect(first, "first-ip"), true);
  assert.equal(manager.connect(second, "second-ip"), true);
  return { manager, first, second };
}

function joinQueue(
  manager: PkRoomManager,
  peer: FakePeer,
  nickname: string,
  inputMethod = "quanpin"
) {
  send(manager, peer, { type: "join_queue", nickname, inputMethod });
}

function matchPair(manager: PkRoomManager, first: FakePeer, second: FakePeer) {
  joinQueue(manager, first, "先到玩家");
  joinQueue(manager, second, "后到玩家");
  const hostFound = first.latest("match_found");
  const guestFound = second.latest("match_found");
  assert.ok(hostFound);
  assert.ok(guestFound);
  return { hostFound, guestFound };
}

describe("PK quick matchmaking", () => {
  it("keeps the first queued player waiting", () => {
    const { manager, first } = quickSetup();
    joinQueue(manager, first, "等待玩家");

    const joined = first.latest("queue_joined");
    assert.ok(joined);
    assert.ok(joined.ticketId);
    assert.equal(typeof joined.joinedAt, "number");
    assert.equal(joined.expiresInMs, 120_000);
    assert.equal(joined.queuedPlayers, 1);
    assert.equal(manager.stats().queuedPlayers, 1);
    assert.equal(manager.stats().rooms, 0);
    assert.equal(manager.stats().matchedReadyRooms, 0);
  });

  it("matches two queued players with the same matchId and config", () => {
    let now = 40_000;
    const usageRecorder = new FakeUsageRecorder();
    const { manager, first, second } = quickSetup({
      now: () => now,
      usageRecorder,
    });
    joinQueue(manager, first, "先到玩家");
    now += 3_000;
    joinQueue(manager, second, "后到玩家");

    const hostFound = first.latest("match_found");
    const guestFound = second.latest("match_found");
    assert.ok(hostFound);
    assert.ok(guestFound);
    assert.equal(hostFound.role, "host");
    assert.equal(guestFound.role, "guest");
    assert.equal(hostFound.matchId, guestFound.matchId);
    assert.deepEqual(hostFound.config, config);
    assert.deepEqual(guestFound.config, config);
    assert.equal(hostFound.peerNickname, "后到玩家");
    assert.equal(guestFound.peerNickname, "先到玩家");
    assert.equal(hostFound.readyExpiresInMs, 20_000);
    assert.equal(manager.stats().queuedPlayers, 0);
    assert.equal(manager.stats().matchedReadyRooms, 1);
    assert.deepEqual(usageRecorder.events, [
      "quickQueueJoined:first-ip",
      "quickQueueJoined:second-ip",
      "quickMatchFound:3000",
    ]);
  });

  it("picks a real city and line from the default route pool", () => {
    const manager = new PkRoomManager({
      codeGenerator: () => "ABC234",
      countdownMs: 0,
      disableRateLimits: true,
      disableSweep: true,
    });
    const first = new FakePeer();
    const second = new FakePeer();
    manager.connect(first, "first-ip");
    manager.connect(second, "second-ip");
    joinQueue(manager, first, "随机玩家一");
    joinQueue(manager, second, "随机玩家二");

    const found = first.latest("match_found");
    assert.ok(found);
    const line = getLineData(found.config.city, found.config.lineId);
    assert.ok(line);
    assert.equal(found.config.inputMethod, "quanpin");
    assert.equal(found.config.shuangpinScheme, "xiaohe");
    assert.equal(found.config.durationSeconds, PK_DURATION_SECONDS);
  });

  it("builds a route pool covering every city with only eligible lines", () => {
    const pool = buildQuickRoutePool();
    assert.deepEqual(
      pool.map((entry) => entry.city),
      CITY_ORDER.filter((city) =>
        inputMethodIsAvailable(city.id, "quanpin")
      ).map((city) => city.id)
    );
    for (const entry of pool) {
      assert.ok(entry.lineIds.length > 0);
      for (const lineId of entry.lineIds) {
        const line = getLineData(entry.city, lineId);
        assert.ok(line);
        const chars = line.stations.reduce(
          (total, station) =>
            total + getStationTarget(station, "quanpin", "xiaohe").length,
          0
        );
        assert.ok(
          chars >= QUICK_ROUTE_MIN_CHARS,
          `${entry.city}/${lineId} below threshold`
        );
      }
    }
  });

  it("rejects players already in a room or already queued", () => {
    const { manager, first, second } = quickSetup();
    send(manager, first, {
      type: "create_room",
      nickname: "建房玩家",
      config,
    });
    joinQueue(manager, first, "建房玩家");
    assert.equal(first.latest("error")?.code, "already_in_room");

    joinQueue(manager, second, "排队玩家");
    joinQueue(manager, second, "排队玩家");
    assert.equal(second.latest("error")?.code, "already_queued");
    assert.equal(manager.stats().queuedPlayers, 1);
  });

  it("never matches a player with themselves", () => {
    const { manager, first } = quickSetup();
    joinQueue(manager, first, "独自玩家");
    joinQueue(manager, first, "独自玩家");

    assert.equal(first.latest("error")?.code, "already_queued");
    assert.equal(first.latest("match_found"), undefined);
    assert.equal(manager.stats().queuedPlayers, 1);
    assert.equal(manager.stats().rooms, 0);
  });

  it("cancels the queue idempotently and clears the ticket immediately", () => {
    const usageRecorder = new FakeUsageRecorder();
    const { manager, first } = quickSetup({ usageRecorder });
    joinQueue(manager, first, "排队玩家");
    send(manager, first, { type: "cancel_queue" });

    assert.equal(first.latest("queue_status")?.queuedPlayers, 0);
    assert.equal(manager.stats().queuedPlayers, 0);

    send(manager, first, { type: "cancel_queue" });
    assert.equal(first.latest("queue_status")?.queuedPlayers, 0);
    assert.equal(first.latest("error"), undefined);

    joinQueue(manager, first, "排队玩家");
    assert.ok(first.latest("queue_joined"));
    assert.deepEqual(usageRecorder.events, [
      "quickQueueJoined:first-ip",
      "quickQueueCancelled",
      "quickQueueJoined:first-ip",
    ]);
  });

  it("removes the ticket immediately on disconnect", () => {
    const { manager, first } = quickSetup();
    joinQueue(manager, first, "排队玩家");
    manager.disconnect(first);

    assert.equal(manager.stats().queuedPlayers, 0);
    assert.equal(manager.stats().connections, 1);
  });

  it("ignores expired tickets when a new player joins", () => {
    let now = 50_000;
    const { manager, first, second } = quickSetup({ now: () => now });
    joinQueue(manager, first, "过期玩家");

    now += 120_000;
    joinQueue(manager, second, "新的玩家");

    assert.equal(second.latest("match_found"), undefined);
    assert.ok(second.latest("queue_joined"));
    const timeout = first.latest("error");
    assert.equal(timeout?.code, "queue_timeout");
    assert.equal(timeout?.recoverable, true);
    assert.equal(manager.stats().queuedPlayers, 1);
  });

  it("times out queued tickets during the sweep", () => {
    let now = 80_000;
    const usageRecorder = new FakeUsageRecorder();
    const { manager, first } = quickSetup({
      now: () => now,
      usageRecorder,
    });
    joinQueue(manager, first, "排队玩家");

    now += 120_000;
    manager.sweepExpiredRooms();

    assert.equal(first.latest("error")?.code, "queue_timeout");
    assert.equal(manager.stats().queuedPlayers, 0);
    assert.deepEqual(usageRecorder.events, [
      "quickQueueJoined:first-ip",
      "quickQueueTimedOut",
    ]);
  });

  it("matches waiting players in FIFO order", () => {
    const codes = ["ABC234", "DEF567"];
    let codeIndex = 0;
    const { manager, first, second } = quickSetup({
      codeGenerator: () => codes[codeIndex++ % codes.length],
    });
    const third = new FakePeer();
    const fourth = new FakePeer();
    manager.connect(third, "third-ip");
    manager.connect(fourth, "fourth-ip");

    joinQueue(manager, first, "玩家一");
    joinQueue(manager, second, "玩家二");
    joinQueue(manager, third, "玩家三");
    joinQueue(manager, fourth, "玩家四");

    const firstFound = first.latest("match_found");
    const secondFound = second.latest("match_found");
    const thirdFound = third.latest("match_found");
    const fourthFound = fourth.latest("match_found");
    assert.ok(firstFound && secondFound && thirdFound && fourthFound);
    assert.equal(firstFound.role, "host");
    assert.equal(firstFound.peerNickname, "玩家二");
    assert.equal(secondFound.role, "guest");
    assert.equal(thirdFound.role, "host");
    assert.equal(thirdFound.peerNickname, "玩家四");
    assert.equal(fourthFound.role, "guest");
    assert.notEqual(firstFound.matchId, thirdFound.matchId);
    assert.equal(manager.stats().rooms, 2);
  });

  it("starts only after both matched players are ready", () => {
    const { manager, first, second } = quickSetup();
    const { hostFound } = matchPair(manager, first, second);

    send(manager, first, { type: "ready" });
    assert.equal(first.latest("start"), undefined);
    assert.deepEqual(first.latest("ready_state"), {
      type: "ready_state",
      hostReady: true,
      guestReady: false,
    });

    send(manager, second, { type: "ready" });
    const hostStart = first.latest("start");
    const guestStart = second.latest("start");
    assert.ok(hostStart);
    assert.ok(guestStart);
    assert.equal(hostStart.matchId, hostFound.matchId);
    assert.equal(guestStart.matchId, hostFound.matchId);
    assert.equal(manager.stats().matchedReadyRooms, 0);
  });

  it("requeues the ready player when the peer never readies", () => {
    let now = 60_000;
    const usageRecorder = new FakeUsageRecorder();
    const { manager, first, second } = quickSetup({
      now: () => now,
      usageRecorder,
    });
    matchPair(manager, first, second);
    send(manager, first, { type: "ready" });

    now += 20_000;
    manager.sweepExpiredRooms();

    assert.deepEqual(first.latest("match_cancelled"), {
      type: "match_cancelled",
      reason: "peer_not_ready",
      requeued: true,
    });
    assert.deepEqual(second.latest("match_cancelled"), {
      type: "match_cancelled",
      reason: "ready_timeout",
      requeued: false,
    });
    assert.equal(manager.stats().rooms, 0);
    assert.equal(manager.stats().queuedPlayers, 1);
    assert.ok(usageRecorder.events.includes("quickReadyTimedOut"));

    // The requeued player receives a fresh queue ticket.
    const rejoined = first.latest("queue_joined");
    assert.ok(rejoined);
    assert.equal(rejoined.queuedPlayers, 1);
    assert.equal(rejoined.expiresInMs, 120_000);
    assert.notEqual(
      rejoined.ticketId,
      second.latest("queue_joined")?.ticketId
    );

    // The requeued player sits at the head and matches the next joiner.
    const third = new FakePeer();
    manager.connect(third, "third-ip");
    joinQueue(manager, third, "新来玩家");
    const hostFound = first.latest("match_found");
    const guestFound = third.latest("match_found");
    assert.ok(hostFound);
    assert.ok(guestFound);
    assert.equal(hostFound.matchId, guestFound.matchId);
    assert.equal(hostFound.role, "host");
    assert.equal(guestFound.role, "guest");
    assert.equal(guestFound.peerNickname, "先到玩家");
    assert.equal(manager.stats().queuedPlayers, 0);
  });

  it("drops both players when neither readies in time", () => {
    let now = 60_000;
    const { manager, first, second } = quickSetup({ now: () => now });
    matchPair(manager, first, second);

    now += 20_000;
    manager.sweepExpiredRooms();

    for (const peer of [first, second]) {
      assert.deepEqual(peer.latest("match_cancelled"), {
        type: "match_cancelled",
        reason: "ready_timeout",
        requeued: false,
      });
    }
    assert.equal(manager.stats().rooms, 0);
    assert.equal(manager.stats().queuedPlayers, 0);
  });

  it("requeues a ready player whose peer disconnects before starting", () => {
    const { manager, first, second } = quickSetup();
    matchPair(manager, first, second);
    send(manager, first, { type: "ready" });

    manager.disconnect(second);

    assert.deepEqual(first.latest("match_cancelled"), {
      type: "match_cancelled",
      reason: "peer_left",
      requeued: true,
    });
    assert.equal(manager.stats().rooms, 0);
    assert.equal(manager.stats().queuedPlayers, 1);

    const third = new FakePeer();
    manager.connect(third, "third-ip");
    joinQueue(manager, third, "新来玩家");
    const hostFound = first.latest("match_found");
    assert.ok(hostFound);
    assert.equal(hostFound.role, "host");
    assert.equal(hostFound.peerNickname, "新来玩家");
  });

  it("does not requeue a player who was not ready when the peer leaves", () => {
    const { manager, first, second } = quickSetup();
    matchPair(manager, first, second);

    manager.disconnect(second);

    assert.deepEqual(first.latest("match_cancelled"), {
      type: "match_cancelled",
      reason: "peer_left",
      requeued: false,
    });
    assert.equal(manager.stats().rooms, 0);
    assert.equal(manager.stats().queuedPlayers, 0);
  });

  it("keeps the peer_left behavior once a quick match is playing", () => {
    const { manager, first, second } = quickSetup();
    matchPair(manager, first, second);
    send(manager, first, { type: "ready" });
    send(manager, second, { type: "ready" });
    assert.ok(first.latest("start"));

    manager.disconnect(second);

    assert.equal(first.latest("peer_left")?.message, "对手已离开，本局已结束");
    assert.equal(first.latest("match_cancelled"), undefined);
    assert.equal(manager.stats().rooms, 0);
  });

  it("rejects non-quanpin quick match with a recoverable error", () => {
    const { manager, first } = quickSetup();
    joinQueue(manager, first, "双拼玩家", "shuangpin");
    const unsupported = first.latest("error");
    assert.equal(unsupported?.code, "unsupported_input_method");
    assert.equal(unsupported?.recoverable, true);
    assert.equal(manager.stats().queuedPlayers, 0);

    manager.receive(
      first,
      JSON.stringify({
        type: "join_queue",
        nickname: "双拼玩家",
        inputMethod: "dvorak",
      })
    );
    assert.equal(first.latest("error")?.code, "invalid_join_queue");
    manager.receive(
      first,
      JSON.stringify({ type: "join_queue", nickname: "x", inputMethod: "quanpin" })
    );
    assert.equal(first.latest("error")?.code, "invalid_join_queue");
  });

  it("returns recoverable errors when the queue or rooms are full", () => {
    const full = quickSetup({ maxQueue: 1 });
    joinQueue(full.manager, full.first, "排队玩家");
    joinQueue(full.manager, full.second, "迟到玩家");
    const queueFull = full.second.latest("error");
    assert.equal(queueFull?.code, "queue_full");
    assert.equal(queueFull?.recoverable, true);
    assert.equal(full.manager.stats().queuedPlayers, 1);

    const busy = quickSetup({ maxRooms: 1 });
    send(busy.manager, busy.first, {
      type: "create_room",
      nickname: "房主玩家",
      config,
    });
    joinQueue(busy.manager, busy.second, "排队玩家");
    const serverBusy = busy.second.latest("error");
    assert.equal(serverBusy?.code, "server_busy");
    assert.equal(serverBusy?.recoverable, true);
  });

  it("rejects connections beyond the connection limit", () => {
    const { manager } = quickSetup({ maxConnections: 2 });
    const extra = new FakePeer();
    assert.equal(manager.connect(extra, "extra-ip"), false);
    assert.equal(extra.latest("error")?.code, "server_busy");
    assert.equal(extra.closed?.code, 1013);
  });

  it("clears the queue ticket when the player enters an invite room", () => {
    const { manager, first } = quickSetup();
    joinQueue(manager, first, "排队玩家");
    assert.equal(manager.stats().queuedPlayers, 1);

    send(manager, first, {
      type: "create_room",
      nickname: "排队玩家",
      config,
    });

    assert.ok(first.latest("room_created"));
    assert.equal(manager.stats().queuedPlayers, 0);
  });

  it("runs a complete quick match and records quick usage events", () => {
    const usageRecorder = new FakeUsageRecorder();
    const { manager, first, second } = quickSetup({
      now: () => 50_000,
      usageRecorder,
    });
    matchPair(manager, first, second);
    send(manager, first, { type: "ready" });
    send(manager, second, { type: "ready" });
    const start = first.latest("start");
    assert.ok(start);
    assert.equal(start.matchId, first.latest("match_found")?.matchId);

    // The reported score is ignored and recomputed server-side.
    send(manager, first, {
      type: "finish",
      score: 999_999,
      wpm: 100,
      accuracy: 100,
      stationsCompleted: 2,
    });
    send(manager, second, {
      type: "finish",
      score: 0,
      wpm: 90,
      accuracy: 90,
      stationsCompleted: 3,
    });

    const result = first.latest("match_result");
    assert.ok(result);
    assert.deepEqual(result, second.latest("match_result"));
    assert.equal(result.matchId, start.matchId);
    assert.equal(result.results.host.score, 100);
    assert.equal(result.results.guest.score, Math.round(90 * 0.9 ** 2));
    assert.equal(result.winner, "host");
    assert.deepEqual(usageRecorder.events, [
      "quickQueueJoined:first-ip",
      "quickQueueJoined:second-ip",
      "quickMatchFound:0",
      "quickMatchStarted",
      "quickMatchCompleted",
    ]);
  });

  it("rejects regressing progress and impossible station jumps", () => {
    let now = 70_000;
    const { manager, first, second } = quickSetup({ now: () => now });
    matchPair(manager, first, second);
    send(manager, first, { type: "ready" });
    send(manager, second, { type: "ready" });

    send(manager, first, {
      type: "progress",
      seq: 1,
      stationsCompleted: 2,
      currentStationIndex: 2,
      currentTargetTyped: 0,
      currentTargetTotal: 8,
      wpm: 200,
      accuracy: 98,
    });
    assert.equal(second.latest("peer_progress")?.stationsCompleted, 2);

    now += 100;
    send(manager, first, {
      type: "progress",
      seq: 2,
      stationsCompleted: 5,
      currentStationIndex: 5,
      currentTargetTyped: 0,
      currentTargetTotal: 8,
      wpm: 300,
      accuracy: 98,
    });
    assert.equal(first.latest("error")?.code, "invalid_progress");
    assert.equal(second.latest("peer_progress")?.stationsCompleted, 2);

    send(manager, first, {
      type: "progress",
      seq: 3,
      stationsCompleted: 1,
      currentStationIndex: 1,
      currentTargetTyped: 0,
      currentTargetTotal: 8,
      wpm: 300,
      accuracy: 98,
    });
    assert.equal(first.latest("error")?.code, "invalid_progress");
    assert.equal(second.latest("peer_progress")?.stationsCompleted, 2);

    // Rejected snapshots do not move the baseline: 2 stations in 1.1s is fine.
    now += 1_000;
    send(manager, first, {
      type: "progress",
      seq: 4,
      stationsCompleted: 4,
      currentStationIndex: 4,
      currentTargetTyped: 0,
      currentTargetTotal: 8,
      wpm: 300,
      accuracy: 98,
    });
    assert.equal(second.latest("peer_progress")?.stationsCompleted, 4);
  });

  it("rejects a finish below the last reported progress", () => {
    const { manager, first, second } = quickSetup();
    matchPair(manager, first, second);
    send(manager, first, { type: "ready" });
    send(manager, second, { type: "ready" });

    send(manager, first, {
      type: "progress",
      seq: 1,
      stationsCompleted: 2,
      currentStationIndex: 2,
      currentTargetTyped: 0,
      currentTargetTotal: 8,
      wpm: 200,
      accuracy: 98,
    });
    send(manager, first, {
      type: "finish",
      score: 100,
      wpm: 100,
      accuracy: 100,
      stationsCompleted: 1,
    });

    const error = first.latest("error");
    assert.equal(error?.code, "invalid_finish");
    assert.equal(error?.recoverable, true);

    // The rejected finish was not recorded, so the match cannot finalize.
    send(manager, second, {
      type: "finish",
      score: 90,
      wpm: 90,
      accuracy: 100,
      stationsCompleted: 3,
    });
    assert.equal(first.latest("match_result"), undefined);
  });

  it("clears the queue, rooms, and ready timers on shutdown", async () => {
    const manager = new PkRoomManager({
      codeGenerator: () => "ABC234",
      countdownMs: 0,
      disableRateLimits: true,
      matchReadyMs: 50,
      routePicker: () => config,
    });
    const first = new FakePeer();
    const second = new FakePeer();
    const third = new FakePeer();
    manager.connect(first, "first-ip");
    manager.connect(second, "second-ip");
    manager.connect(third, "third-ip");
    joinQueue(manager, first, "匹配玩家一");
    joinQueue(manager, second, "匹配玩家二");
    assert.ok(first.latest("match_found"));
    joinQueue(manager, third, "排队玩家三");
    assert.equal(manager.stats().queuedPlayers, 1);

    manager.shutdown();

    assert.equal(manager.stats().queuedPlayers, 0);
    assert.equal(manager.stats().rooms, 0);
    assert.equal(manager.stats().connections, 0);
    assert.equal(first.closed?.code, 1012);
    await new Promise((resolve) => setTimeout(resolve, 120));
    assert.equal(first.latest("match_cancelled"), undefined);
  });
});
