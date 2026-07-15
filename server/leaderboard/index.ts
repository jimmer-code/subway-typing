import { serve } from "@hono/node-server";
import { resolve } from "node:path";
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
const app = createLeaderboardApp({
  db,
  ipHashSecret: process.env.LEADERBOARD_IP_HASH_SECRET,
  allowedOrigins: process.env.LEADERBOARD_ALLOWED_ORIGINS?.split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
});

const server = serve({ fetch: app.fetch, port }, (info) => {
  console.log(`排行榜 API: http://localhost:${info.port}/api/leaderboard/v1/health`);
  console.log(`SQLite: ${databasePath}`);
});

function shutdown() {
  server.close(() => {
    db.close();
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
