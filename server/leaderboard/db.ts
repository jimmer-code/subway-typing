import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";

export type LeaderboardDb = Database.Database;

export interface BoardKeyParts {
  rulesetVersion: string;
  arena: "human" | "ai";
  mode: "loop" | "adventure";
  city: string;
  lineId: string;
  method: string;
}

export function parseBoardKey(boardKey: string): BoardKeyParts | null {
  const parts = boardKey.split("|");
  let rulesetPart: string;
  let arena: string;
  let mode: string;
  let city: string;
  let lineId: string;
  let method: string;
  if (parts.length === 6) {
    [rulesetPart, arena, mode, city, lineId, method] = parts;
  } else if (parts.length === 5) {
    [rulesetPart, mode, city, lineId, method] = parts;
    arena = "human";
  } else {
    return null;
  }
  if (!rulesetPart.startsWith("r") || rulesetPart.length < 2) return null;
  const rulesetVersion = rulesetPart.slice(1);
  if (!rulesetVersion) return null;
  if (arena !== "human" && arena !== "ai") return null;
  if (mode !== "loop" && mode !== "adventure") return null;
  if (!city || !lineId || !method) return null;
  return { rulesetVersion, arena, mode, city, lineId, method };
}

export function backfillLeaderboardEntryScope(db: LeaderboardDb): number {
  const keys = db
    .prepare(
      `SELECT DISTINCT board_key
       FROM leaderboard_entries
       WHERE arena IS NULL OR arena = ''`
    )
    .all() as { board_key: string }[];
  if (keys.length === 0) return 0;

  const update = db.prepare(
    `UPDATE leaderboard_entries
     SET arena = @arena,
         mode = @mode,
         city = @city,
         line_id = @line_id,
         input_method = @method,
         ruleset_version = @rulesetVersion
     WHERE board_key = @board_key
       AND (arena IS NULL OR arena = '')`
  );

  let updated = 0;
  const apply = db.transaction(() => {
    for (const { board_key } of keys) {
      const parsed = parseBoardKey(board_key);
      if (!parsed) continue;
      updated += update.run({
        arena: parsed.arena,
        mode: parsed.mode,
        city: parsed.city,
        line_id: parsed.lineId,
        method: parsed.method,
        rulesetVersion: parsed.rulesetVersion,
        board_key,
      }).changes;
    }
  });
  apply();
  return updated;
}

export function openLeaderboardDb(filename: string): LeaderboardDb {
  if (filename !== ":memory:") {
    mkdirSync(dirname(filename), { recursive: true });
  }

  const db = new Database(filename);
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  if (filename !== ":memory:") {
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS players (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      public_tag TEXT NOT NULL UNIQUE,
      nickname TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS ranked_runs (
      id TEXT PRIMARY KEY,
      player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      board_key TEXT NOT NULL,
      mode TEXT NOT NULL DEFAULT 'loop',
      arena TEXT NOT NULL DEFAULT 'human',
      city TEXT NOT NULL,
      line_id TEXT NOT NULL,
      route_json TEXT,
      input_method TEXT NOT NULL,
      scheme TEXT NOT NULL,
      ruleset_version TEXT NOT NULL,
      issued_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL,
      consumed_at INTEGER,
      idempotency_key TEXT,
      bot_name TEXT,
      pow_challenge TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      result_json TEXT
    );

    CREATE TABLE IF NOT EXISTS leaderboard_migrations (
      id TEXT PRIMARY KEY,
      applied_at INTEGER NOT NULL,
      details_json TEXT
    );

    CREATE INDEX IF NOT EXISTS ranked_runs_expiry_idx
      ON ranked_runs(expires_at, status);

    CREATE TABLE IF NOT EXISTS leaderboard_entries (
      board_key TEXT NOT NULL,
      period TEXT NOT NULL,
      period_key TEXT NOT NULL,
      player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      scheme TEXT NOT NULL,
      bot_name TEXT,
      score INTEGER NOT NULL,
      base_score INTEGER NOT NULL DEFAULT 0,
      wpm INTEGER NOT NULL,
      accuracy_x10 INTEGER NOT NULL,
      stations_completed INTEGER NOT NULL,
      target_units INTEGER NOT NULL DEFAULT 0,
      elapsed_ms INTEGER NOT NULL,
      achieved_at INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'visible',
      arena TEXT,
      mode TEXT,
      city TEXT,
      line_id TEXT,
      input_method TEXT,
      ruleset_version TEXT,
      PRIMARY KEY (board_key, period, period_key, player_id)
    );

    CREATE INDEX IF NOT EXISTS leaderboard_scope_rank_idx
      ON leaderboard_entries(
        board_key,
        period,
        period_key,
        status,
        score DESC,
        accuracy_x10 DESC,
        stations_completed DESC,
        achieved_at ASC,
        player_id ASC
      );

    CREATE INDEX IF NOT EXISTS leaderboard_adventure_rank_idx
      ON leaderboard_entries(
        board_key,
        period,
        period_key,
        status,
        stations_completed DESC,
        wpm DESC,
        accuracy_x10 DESC,
        achieved_at ASC,
        player_id ASC
      );
  `);

  const rankedRunColumns = db
    .prepare("PRAGMA table_info(ranked_runs)")
    .all() as { name: string }[];
  const rankedRunColumnNames = new Set(rankedRunColumns.map((column) => column.name));
  if (!rankedRunColumnNames.has("mode")) {
    db.exec("ALTER TABLE ranked_runs ADD COLUMN mode TEXT NOT NULL DEFAULT 'loop'");
  }
  if (!rankedRunColumnNames.has("route_json")) {
    db.exec("ALTER TABLE ranked_runs ADD COLUMN route_json TEXT");
  }
  if (!rankedRunColumnNames.has("arena")) {
    db.exec("ALTER TABLE ranked_runs ADD COLUMN arena TEXT NOT NULL DEFAULT 'human'");
  }
  if (!rankedRunColumnNames.has("bot_name")) {
    db.exec("ALTER TABLE ranked_runs ADD COLUMN bot_name TEXT");
  }
  if (!rankedRunColumnNames.has("pow_challenge")) {
    db.exec("ALTER TABLE ranked_runs ADD COLUMN pow_challenge TEXT");
  }

  const leaderboardEntryColumns = db
    .prepare("PRAGMA table_info(leaderboard_entries)")
    .all() as { name: string }[];
  const leaderboardEntryColumnNames = new Set(
    leaderboardEntryColumns.map((column) => column.name)
  );
  if (!leaderboardEntryColumnNames.has("base_score")) {
    db.exec(
      "ALTER TABLE leaderboard_entries ADD COLUMN base_score INTEGER NOT NULL DEFAULT 0"
    );
    db.exec("UPDATE leaderboard_entries SET base_score = score");
  }
  if (!leaderboardEntryColumnNames.has("target_units")) {
    db.exec(
      "ALTER TABLE leaderboard_entries ADD COLUMN target_units INTEGER NOT NULL DEFAULT 0"
    );
  }
  if (!leaderboardEntryColumnNames.has("bot_name")) {
    db.exec("ALTER TABLE leaderboard_entries ADD COLUMN bot_name TEXT");
  }
  for (const column of [
    "arena",
    "mode",
    "city",
    "line_id",
    "input_method",
    "ruleset_version",
  ] as const) {
    if (!leaderboardEntryColumnNames.has(column)) {
      db.exec(`ALTER TABLE leaderboard_entries ADD COLUMN ${column} TEXT`);
    }
  }
  backfillLeaderboardEntryScope(db);

  db.exec(`
    CREATE INDEX IF NOT EXISTS leaderboard_adventure_v2_rank_idx
      ON leaderboard_entries(
        board_key,
        period,
        period_key,
        status,
        score DESC,
        accuracy_x10 DESC,
        wpm DESC,
        target_units DESC,
        achieved_at ASC,
        player_id ASC
      );

    CREATE INDEX IF NOT EXISTS leaderboard_overall_scope_idx
      ON leaderboard_entries(
        arena,
        mode,
        input_method,
        ruleset_version,
        period,
        period_key,
        status,
        score DESC
      );

    CREATE TABLE IF NOT EXISTS spelling_reports (
      id TEXT PRIMARY KEY,
      created_at INTEGER NOT NULL,
      city TEXT NOT NULL,
      station_name TEXT NOT NULL,
      line_id TEXT,
      field TEXT NOT NULL,
      current_value TEXT NOT NULL,
      suggested_value TEXT NOT NULL,
      note TEXT,
      context_json TEXT,
      reporter_player_id TEXT REFERENCES players(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'open',
      resolved_note TEXT,
      resolved_at INTEGER
    );

    CREATE INDEX IF NOT EXISTS spelling_reports_open_idx
      ON spelling_reports(status, created_at DESC);

    CREATE INDEX IF NOT EXISTS spelling_reports_station_idx
      ON spelling_reports(city, station_name, field, created_at DESC);
  `);

  return db;
}
