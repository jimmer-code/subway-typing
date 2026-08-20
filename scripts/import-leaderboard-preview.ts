import { createHash } from "node:crypto";
import { rmSync } from "node:fs";
import { resolve } from "node:path";
import { backfillAdventureV2 } from "../server/leaderboard/backfill-adventure-v2";
import {
  backfillLeaderboardEntryScope,
  openLeaderboardDb,
} from "../server/leaderboard/db";

interface PreviewPayload {
  exportedAt: number;
  players: Array<{
    id: string;
    public_tag: string;
    nickname: string;
    created_at: number;
    last_seen_at: number;
  }>;
  rankedRuns: Array<{
    id: string;
    player_id: string;
    board_key: string;
    mode: string;
    city: string;
    line_id: string;
    route_json: string | null;
    input_method: string;
    scheme: string;
    ruleset_version: string;
    issued_at: number;
    expires_at: number;
    consumed_at: number | null;
    status: string;
    result_json: string | null;
  }>;
  leaderboardEntries: Array<{
    board_key: string;
    period: string;
    period_key: string;
    player_id: string;
    scheme: string;
    score: number;
    wpm: number;
    accuracy_x10: number;
    stations_completed: number;
    elapsed_ms: number;
    achieved_at: number;
    status: string;
  }>;
}

async function readStdin(): Promise<string> {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  return input;
}

async function main() {
  const databasePath = resolve(
    process.env.LEADERBOARD_DB ?? ".data/leaderboard-r2-preview.sqlite"
  );
  for (const suffix of ["", "-wal", "-shm"]) {
    rmSync(`${databasePath}${suffix}`, { force: true });
  }

  const payload = JSON.parse(await readStdin()) as PreviewPayload;
  const db = openLeaderboardDb(databasePath);

  const importSnapshot = db.transaction(() => {
    const insertPlayer = db.prepare(
      `INSERT INTO players (
        id, token_hash, public_tag, nickname, created_at, last_seen_at
      ) VALUES (
        @id, @token_hash, @public_tag, @nickname, @created_at, @last_seen_at
      )`
    );
    for (const player of payload.players) {
      insertPlayer.run({
        ...player,
        token_hash: createHash("sha256")
          .update(`local-preview:${player.id}`)
          .digest("hex"),
      });
    }

    const insertRun = db.prepare(
      `INSERT INTO ranked_runs (
        id, player_id, board_key, mode, city, line_id, route_json, input_method,
        scheme, ruleset_version, issued_at, expires_at, consumed_at,
        idempotency_key, status, result_json
      ) VALUES (
        @id, @player_id, @board_key, @mode, @city, @line_id, @route_json,
        @input_method, @scheme, @ruleset_version, @issued_at, @expires_at,
        @consumed_at, NULL, @status, @result_json
      )`
    );
    for (const run of payload.rankedRuns) insertRun.run(run);

    const insertEntry = db.prepare(
      `INSERT INTO leaderboard_entries (
        board_key, period, period_key, player_id, scheme, score, base_score, wpm,
        accuracy_x10, stations_completed, target_units, elapsed_ms, achieved_at, status
      ) VALUES (
        @board_key, @period, @period_key, @player_id, @scheme, @score, @score, @wpm,
        @accuracy_x10, @stations_completed, 0, @elapsed_ms, @achieved_at, @status
      )`
    );
    for (const entry of payload.leaderboardEntries) insertEntry.run(entry);
  });

  try {
    importSnapshot();
    const backfill = backfillAdventureV2(db, payload.exportedAt);
    backfillLeaderboardEntryScope(db);
    console.log(
      JSON.stringify(
        {
          databasePath,
          exportedAt: new Date(payload.exportedAt).toISOString(),
          players: payload.players.length,
          rankedRuns: payload.rankedRuns.length,
          sourceEntries: payload.leaderboardEntries.length,
          backfill,
        },
        null,
        2
      )
    );
  } finally {
    db.close();
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
