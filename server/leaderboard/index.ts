import { serve } from "@hono/node-server";
import { resolve } from "node:path";
import { Hono } from "hono";
import { WebSocket, WebSocketServer } from "ws";
import { createPkApp } from "../pk/app";
import { PkRoomManager } from "../pk/room-manager";
import { PkUsageStore } from "../pk/usage-store";
import { createLeaderboardApp } from "./app";
import { backfillAdventureV2 } from "./backfill-adventure-v2";
import { openLeaderboardDb } from "./db";

const port = Number(process.env.LEADERBOARD_PORT ?? 4320);
const databasePath = resolve(
  process.env.LEADERBOARD_DB ?? ".data/leaderboard.sqlite"
);
const db = openLeaderboardDb(databasePath);
const backfill = backfillAdventureV2(db);
if (!backfill.skipped) {
  console.log(
    `冒险榜 r2 回填: ${backfill.eligibleRuns}/${backfill.runsScanned} 局，${backfill.entriesWritten} 条榜单记录`
  );
}
const allowedOrigins = process.env.LEADERBOARD_ALLOWED_ORIGINS?.split(",")
  .map((origin) => origin.trim())
  .filter(Boolean);
const leaderboardApp = createLeaderboardApp({
  db,
  ipHashSecret: process.env.LEADERBOARD_IP_HASH_SECRET,
  allowedOrigins,
});
const usageStore = new PkUsageStore(db);
const roomManager = new PkRoomManager({ usageRecorder: usageStore });
const pkApp = createPkApp({
  roomManager,
  usageStore,
  allowedOrigins,
  ipHashSecret: process.env.LEADERBOARD_IP_HASH_SECRET,
});
const app = new Hono();
app.route("/", pkApp);
app.route("/", leaderboardApp);

const wss = new WebSocketServer({
  noServer: true,
  maxPayload: 4 * 1024,
  perMessageDeflate: false,
});

const server = serve(
  { fetch: app.fetch, port, websocket: { server: wss } },
  (info) => {
    console.log(
      `排行榜 API: http://localhost:${info.port}/api/leaderboard/v1/health`
    );
    console.log(`1v1 联机: ws://localhost:${info.port}/api/pk/v1/ws`);
    console.log(`SQLite: ${databasePath}`);
  }
);

type HeartbeatSocket = WebSocket & { isAlive?: boolean };
wss.on("connection", (socket: HeartbeatSocket) => {
  socket.isAlive = true;
  socket.on("pong", () => {
    socket.isAlive = true;
  });
});
const heartbeat = setInterval(() => {
  for (const socket of wss.clients as Set<HeartbeatSocket>) {
    if (socket.isAlive === false) {
      socket.terminate();
      continue;
    }
    socket.isAlive = false;
    socket.ping();
  }
}, 30_000);
heartbeat.unref();

let shuttingDown = false;
function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  clearInterval(heartbeat);
  roomManager.shutdown();
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => {
    for (const socket of wss.clients) socket.terminate();
  }, 5_000).unref();
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
