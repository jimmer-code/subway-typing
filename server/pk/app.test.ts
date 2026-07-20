import assert from "node:assert/strict";
import type { Server } from "node:http";
import { afterEach, describe, it } from "node:test";
import { serve } from "@hono/node-server";
import { WebSocket, WebSocketServer } from "ws";
import {
  PK_DURATION_SECONDS,
  type PkHealth,
  type PkRoomConfig,
  type PkServerMessage,
  type PkUsageStats,
} from "../../src/lib/pk-types";
import {
  openLeaderboardDb,
  type LeaderboardDb,
} from "../leaderboard/db";
import { createPkApp } from "./app";
import {
  PkRoomManager,
  type PkRoomManagerOptions,
} from "./room-manager";
import { PkUsageStore } from "./usage-store";

const quickConfig: PkRoomConfig = {
  city: "shenzhen",
  lineId: "1",
  inputMethod: "quanpin",
  shuangpinScheme: "xiaohe",
  durationSeconds: PK_DURATION_SECONDS,
};

interface RunningServer {
  manager: PkRoomManager;
  server: Server;
  wss: WebSocketServer;
  port: number;
  sockets: WebSocket[];
  db: LeaderboardDb;
}

const running: RunningServer[] = [];

afterEach(async () => {
  for (const item of running.splice(0)) {
    for (const socket of item.sockets) socket.terminate();
    item.manager.shutdown();
    await new Promise<void>((resolve) => item.server.close(() => resolve()));
    item.db.close();
  }
});

async function startServer(
  managerOptions: Partial<PkRoomManagerOptions> = {}
): Promise<RunningServer> {
  const db = openLeaderboardDb(":memory:");
  const usageStore = new PkUsageStore(db);
  const manager = new PkRoomManager({
    codeGenerator: () => "ABC234",
    countdownMs: 0,
    disableRateLimits: true,
    disableSweep: true,
    usageRecorder: usageStore,
    ...managerOptions,
  });
  const app = createPkApp({
    roomManager: manager,
    usageStore,
    allowedOrigins: ["http://localhost:3000"],
  });
  const wss = new WebSocketServer({
    noServer: true,
    maxPayload: 4 * 1024,
    perMessageDeflate: false,
  });
  let port = 0;
  const server = await new Promise<Server>((resolve) => {
    const listening = serve(
      { fetch: app.fetch, port: 0, websocket: { server: wss } },
      (info) => {
        port = info.port;
        resolve(listening as Server);
      }
    );
  });
  const item = { manager, server, wss, port, sockets: [], db };
  running.push(item);
  return item;
}

async function openSocket(item: RunningServer): Promise<WebSocket> {
  const socket = new WebSocket(`ws://127.0.0.1:${item.port}/api/pk/v1/ws`, {
    origin: "http://localhost:3000",
  });
  item.sockets.push(socket);
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  return socket;
}

function nextMessage<T extends PkServerMessage["type"]>(
  socket: WebSocket,
  type: T
): Promise<Extract<PkServerMessage, { type: T }>> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error(`Timed out waiting for ${type}`)),
      2_000
    );
    const onMessage = (raw: WebSocket.RawData) => {
      const message = JSON.parse(raw.toString()) as PkServerMessage;
      if (message.type !== type) return;
      clearTimeout(timeout);
      socket.off("message", onMessage);
      resolve(message as Extract<PkServerMessage, { type: T }>);
    };
    socket.on("message", onMessage);
  });
}

async function waitFor(
  check: () => boolean,
  description: string
): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline) {
    if (check()) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail(`Timed out waiting for ${description}`);
}

describe("PK WebSocket app", () => {
  it("serves health and upgrades two real WebSocket clients", async () => {
    const item = await startServer();
    const healthResponse = await fetch(
      `http://127.0.0.1:${item.port}/api/pk/v1/health`
    );
    assert.equal(healthResponse.status, 200);
    const health = (await healthResponse.json()) as PkHealth;
    assert.deepEqual(health, {
      status: "ok",
      rooms: 0,
      connections: 0,
      activePlayers: 0,
      playingRooms: 0,
      queuedPlayers: 0,
      matchedReadyRooms: 0,
      maxRooms: 100,
      maxConnections: 200,
    });

    const host = await openSocket(item);
    const guest = await openSocket(item);
    const roomCreated = nextMessage(host, "room_created");
    host.send(
      JSON.stringify({
        type: "create_room",
        nickname: "本地房主",
        config: {
          city: "shenzhen",
          lineId: "1",
          inputMethod: "quanpin",
          shuangpinScheme: "xiaohe",
          durationSeconds: PK_DURATION_SECONDS,
        },
      })
    );
    assert.equal((await roomCreated).roomCode, "ABC234");

    const hostPeerJoined = nextMessage(host, "peer_joined");
    const guestJoined = nextMessage(guest, "room_joined");
    guest.send(
      JSON.stringify({
        type: "join_room",
        nickname: "本地乘客",
        roomCode: "ABC234",
      })
    );
    assert.equal((await guestJoined).peerNickname, "本地房主");
    assert.equal((await hostPeerJoined).peerNickname, "本地乘客");

    const hostStart = nextMessage(host, "start");
    const guestStart = nextMessage(guest, "start");
    host.send(JSON.stringify({ type: "ready" }));
    guest.send(JSON.stringify({ type: "ready" }));
    assert.equal((await hostStart).matchId, (await guestStart).matchId);

    const statsResponse = await fetch(
      `http://127.0.0.1:${item.port}/api/pk/v1/stats`
    );
    assert.equal(statsResponse.status, 200);
    const stats = (await statsResponse.json()) as PkUsageStats;
    assert.equal(stats.live.activePlayers, 2);
    assert.deepEqual(stats.today, {
      uniquePlayers: 1,
      playersEntered: 2,
      roomsCreated: 1,
      roomsPaired: 1,
      matchesStarted: 1,
      matchesCompleted: 0,
    });
    // The invite flow leaves all quick-match counters at zero.
    assert.equal(stats.quick.today.queueJoined, 0);
    assert.equal(stats.quick.today.matchesFound, 0);
    assert.equal(stats.quick.today.matchesStarted, 0);
  });

  it("rejects WebSocket upgrades from an unknown origin", async () => {
    const item = await startServer();
    const socket = new WebSocket(
      `ws://127.0.0.1:${item.port}/api/pk/v1/ws`,
      { origin: "https://evil.example" }
    );
    item.sockets.push(socket);

    const status = await new Promise<number>((resolve, reject) => {
      socket.once("unexpected-response", (_request, response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      });
      socket.once("open", () => reject(new Error("upgrade should fail")));
      socket.once("error", () => {
        // ws emits an error after the rejected HTTP upgrade in some versions.
      });
    });
    assert.equal(status, 403);
  });

  it("matches two queued players through a full quick game", async () => {
    const item = await startServer({ routePicker: () => quickConfig });
    const first = await openSocket(item);
    const second = await openSocket(item);

    const firstJoined = nextMessage(first, "queue_joined");
    first.send(
      JSON.stringify({
        type: "join_queue",
        nickname: "快速玩家甲",
        inputMethod: "quanpin",
      })
    );
    assert.equal((await firstJoined).queuedPlayers, 1);

    const firstFound = nextMessage(first, "match_found");
    const secondFound = nextMessage(second, "match_found");
    second.send(
      JSON.stringify({
        type: "join_queue",
        nickname: "快速玩家乙",
        inputMethod: "quanpin",
      })
    );
    const host = await firstFound;
    const guest = await secondFound;
    assert.equal(host.role, "host");
    assert.equal(guest.role, "guest");
    assert.equal(host.matchId, guest.matchId);
    assert.deepEqual(guest.config, quickConfig);
    assert.equal(host.peerNickname, "快速玩家乙");
    assert.equal(guest.peerNickname, "快速玩家甲");

    const healthResponse = await fetch(
      `http://127.0.0.1:${item.port}/api/pk/v1/health`
    );
    const health = (await healthResponse.json()) as PkHealth;
    assert.equal(health.matchedReadyRooms, 1);
    assert.equal(health.queuedPlayers, 0);
    assert.equal(health.rooms, 1);

    const firstStart = nextMessage(first, "start");
    const secondStart = nextMessage(second, "start");
    first.send(JSON.stringify({ type: "ready" }));
    second.send(JSON.stringify({ type: "ready" }));
    assert.equal((await firstStart).matchId, host.matchId);
    assert.equal((await secondStart).matchId, host.matchId);

    const secondProgress = nextMessage(second, "peer_progress");
    first.send(
      JSON.stringify({
        type: "progress",
        seq: 1,
        stationsCompleted: 2,
        currentStationIndex: 2,
        currentTargetTyped: 3,
        currentTargetTotal: 8,
        wpm: 200,
        accuracy: 98,
      })
    );
    assert.equal((await secondProgress).stationsCompleted, 2);
    assert.equal((await secondProgress).peerNickname, "快速玩家甲");

    const firstResult = nextMessage(first, "match_result");
    const secondResult = nextMessage(second, "match_result");
    first.send(
      JSON.stringify({
        type: "finish",
        score: 999_999,
        wpm: 100,
        accuracy: 100,
        stationsCompleted: 2,
      })
    );
    second.send(
      JSON.stringify({
        type: "finish",
        score: 90,
        wpm: 90,
        accuracy: 100,
        stationsCompleted: 3,
      })
    );
    const result = await firstResult;
    assert.deepEqual(await secondResult, result);
    assert.equal(result.matchId, host.matchId);
    // The fake client score is replaced by the server-side computation.
    assert.equal(result.results.host.score, 100);
    assert.equal(result.winner, "host");

    const statsResponse = await fetch(
      `http://127.0.0.1:${item.port}/api/pk/v1/stats`
    );
    const stats = (await statsResponse.json()) as PkUsageStats;
    assert.equal(stats.today.playersEntered, 2);
    assert.equal(stats.today.roomsCreated, 0);
    assert.equal(stats.today.matchesStarted, 0);
    assert.equal(stats.today.matchesCompleted, 0);
    assert.equal(stats.quick.today.queueJoined, 2);
    assert.equal(stats.quick.today.matchesFound, 1);
    assert.equal(stats.quick.today.matchesStarted, 1);
    assert.equal(stats.quick.today.matchesCompleted, 1);
    assert.equal(stats.quick.today.waitCount, 1);
    assert.equal(stats.quick.today.waitBuckets.le5s, 1);
    assert.equal(stats.live.queuedPlayers, 0);
    assert.equal(stats.live.matchedReadyRooms, 0);

    first.close();
    second.close();
    await waitFor(
      () => item.manager.stats().connections === 0,
      "both connections to close"
    );
    assert.equal(item.manager.stats().rooms, 0);
    assert.equal(item.manager.stats().queuedPlayers, 0);
  });
});
