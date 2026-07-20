import type {
  PkHealth,
  PkQuickUsagePeriod,
  PkUsagePeriod,
  PkUsageStats,
} from "../../src/lib/pk-types";
import type { LeaderboardDb } from "../leaderboard/db";
import type { PkUsageRecorder } from "./room-manager";

const DAY_MS = 24 * 60 * 60 * 1_000;
const SHANGHAI_TIMEZONE = "Asia/Shanghai";
const dayFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: SHANGHAI_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

type UsageEvent =
  | "roomCreated"
  | "roomPaired"
  | "matchStarted"
  | "matchCompleted";

interface UsageRow {
  playersEntered: number;
  roomsCreated: number;
  roomsPaired: number;
  matchesStarted: number;
  matchesCompleted: number;
}

interface QuickUsageDelta {
  queueJoined: number;
  queueCancelled: number;
  queueTimedOut: number;
  matchesFound: number;
  readyTimedOut: number;
  matchesStarted: number;
  matchesCompleted: number;
  waitMsTotal: number;
  waitCount: number;
  waitLe5: number;
  wait6To15: number;
  wait16To30: number;
  wait31To60: number;
  wait61To120: number;
}

type QuickUsageRow = QuickUsageDelta;

export interface PkUsageStoreOptions {
  now?: () => number;
}

export class PkUsageStore implements PkUsageRecorder {
  private readonly now: () => number;

  constructor(
    private readonly db: LeaderboardDb,
    options: PkUsageStoreOptions = {}
  ) {
    this.now = options.now ?? Date.now;
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS pk_usage_daily (
        day TEXT PRIMARY KEY,
        players_entered INTEGER NOT NULL DEFAULT 0,
        rooms_created INTEGER NOT NULL DEFAULT 0,
        rooms_paired INTEGER NOT NULL DEFAULT 0,
        matches_started INTEGER NOT NULL DEFAULT 0,
        matches_completed INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS pk_usage_players (
        player_key TEXT PRIMARY KEY,
        first_seen_at INTEGER NOT NULL,
        last_seen_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pk_usage_daily_players (
        day TEXT NOT NULL,
        player_key TEXT NOT NULL,
        PRIMARY KEY (day, player_key)
      ) WITHOUT ROWID;

      CREATE INDEX IF NOT EXISTS pk_usage_daily_players_day_idx
        ON pk_usage_daily_players(day);

      CREATE TABLE IF NOT EXISTS pk_quick_usage_daily (
        day TEXT PRIMARY KEY,
        queue_joined INTEGER NOT NULL DEFAULT 0,
        queue_cancelled INTEGER NOT NULL DEFAULT 0,
        queue_timed_out INTEGER NOT NULL DEFAULT 0,
        matches_found INTEGER NOT NULL DEFAULT 0,
        ready_timed_out INTEGER NOT NULL DEFAULT 0,
        matches_started INTEGER NOT NULL DEFAULT 0,
        matches_completed INTEGER NOT NULL DEFAULT 0,
        wait_ms_total INTEGER NOT NULL DEFAULT 0,
        wait_count INTEGER NOT NULL DEFAULT 0,
        wait_le5 INTEGER NOT NULL DEFAULT 0,
        wait_6_15 INTEGER NOT NULL DEFAULT 0,
        wait_16_30 INTEGER NOT NULL DEFAULT 0,
        wait_31_60 INTEGER NOT NULL DEFAULT 0,
        wait_61_120 INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  recordRoomCreated(playerKey: string): void {
    this.record("roomCreated", playerKey);
  }

  recordRoomPaired(playerKey: string): void {
    this.record("roomPaired", playerKey);
  }

  recordMatchStarted(): void {
    this.record("matchStarted");
  }

  recordMatchCompleted(): void {
    this.record("matchCompleted");
  }

  recordQuickQueueJoined(playerKey: string): void {
    const now = this.now();
    const day = shanghaiDay(now);
    this.db.transaction(() => {
      this.addDailyUsage({
        day,
        playersEntered: 1,
        roomsCreated: 0,
        roomsPaired: 0,
        matchesStarted: 0,
        matchesCompleted: 0,
      });
      this.registerPlayer(day, playerKey, now);
      this.addQuickUsage(day, { queueJoined: 1 });
    })();
  }

  recordQuickQueueCancelled(): void {
    this.addQuickUsage(shanghaiDay(this.now()), { queueCancelled: 1 });
  }

  recordQuickQueueTimedOut(): void {
    this.addQuickUsage(shanghaiDay(this.now()), { queueTimedOut: 1 });
  }

  recordQuickMatchFound(waitMs: number): void {
    this.addQuickUsage(shanghaiDay(this.now()), {
      matchesFound: 1,
      waitMsTotal: Math.max(0, Math.round(waitMs)),
      waitCount: 1,
      [waitBucketKey(waitMs)]: 1,
    });
  }

  recordQuickReadyTimedOut(): void {
    this.addQuickUsage(shanghaiDay(this.now()), { readyTimedOut: 1 });
  }

  recordQuickMatchStarted(): void {
    this.addQuickUsage(shanghaiDay(this.now()), { matchesStarted: 1 });
  }

  recordQuickMatchCompleted(): void {
    this.addQuickUsage(shanghaiDay(this.now()), { matchesCompleted: 1 });
  }

  snapshot(live: PkHealth): PkUsageStats {
    const now = this.now();
    const today = shanghaiDay(now);
    const firstDay = shanghaiDay(now - 6 * DAY_MS);
    return {
      status: "ok",
      generatedAt: new Date(now).toISOString(),
      timezone: SHANGHAI_TIMEZONE,
      uniquePlayersAreApproximate: true,
      live,
      today: this.readPeriod("day = ?", [today]),
      last7Days: this.readPeriod("day BETWEEN ? AND ?", [firstDay, today]),
      allTime: this.readPeriod(),
      quick: {
        today: this.readQuickPeriod("day = ?", [today]),
        last7Days: this.readQuickPeriod("day BETWEEN ? AND ?", [
          firstDay,
          today,
        ]),
        allTime: this.readQuickPeriod(),
      },
    };
  }

  private record(event: UsageEvent, playerKey?: string): void {
    const now = this.now();
    const day = shanghaiDay(now);
    this.db.transaction(() => {
      this.addDailyUsage({
        day,
        playersEntered: playerKey ? 1 : 0,
        roomsCreated: event === "roomCreated" ? 1 : 0,
        roomsPaired: event === "roomPaired" ? 1 : 0,
        matchesStarted: event === "matchStarted" ? 1 : 0,
        matchesCompleted: event === "matchCompleted" ? 1 : 0,
      });
      if (playerKey) this.registerPlayer(day, playerKey, now);
    })();
  }

  private addDailyUsage(values: {
    day: string;
    playersEntered: number;
    roomsCreated: number;
    roomsPaired: number;
    matchesStarted: number;
    matchesCompleted: number;
  }): void {
    this.db
      .prepare(
        `INSERT INTO pk_usage_daily (
           day,
           players_entered,
           rooms_created,
           rooms_paired,
           matches_started,
           matches_completed
         ) VALUES (
           @day,
           @playersEntered,
           @roomsCreated,
           @roomsPaired,
           @matchesStarted,
           @matchesCompleted
         )
         ON CONFLICT(day) DO UPDATE SET
           players_entered = players_entered + excluded.players_entered,
           rooms_created = rooms_created + excluded.rooms_created,
           rooms_paired = rooms_paired + excluded.rooms_paired,
           matches_started = matches_started + excluded.matches_started,
           matches_completed = matches_completed + excluded.matches_completed`
      )
      .run(values);
  }

  private registerPlayer(
    day: string,
    playerKey: string,
    now: number
  ): void {
    this.db
      .prepare(
        `INSERT INTO pk_usage_players (
           player_key,
           first_seen_at,
           last_seen_at
         ) VALUES (?, ?, ?)
         ON CONFLICT(player_key) DO UPDATE SET
           last_seen_at = excluded.last_seen_at`
      )
      .run(playerKey, now, now);
    this.db
      .prepare(
        `INSERT OR IGNORE INTO pk_usage_daily_players (day, player_key)
         VALUES (?, ?)`
      )
      .run(day, playerKey);
  }

  private addQuickUsage(
    day: string,
    delta: Partial<QuickUsageDelta>
  ): void {
    const values: QuickUsageDelta & { day: string } = {
      day,
      queueJoined: 0,
      queueCancelled: 0,
      queueTimedOut: 0,
      matchesFound: 0,
      readyTimedOut: 0,
      matchesStarted: 0,
      matchesCompleted: 0,
      waitMsTotal: 0,
      waitCount: 0,
      waitLe5: 0,
      wait6To15: 0,
      wait16To30: 0,
      wait31To60: 0,
      wait61To120: 0,
      ...delta,
    };
    this.db
      .prepare(
        `INSERT INTO pk_quick_usage_daily (
           day,
           queue_joined,
           queue_cancelled,
           queue_timed_out,
           matches_found,
           ready_timed_out,
           matches_started,
           matches_completed,
           wait_ms_total,
           wait_count,
           wait_le5,
           wait_6_15,
           wait_16_30,
           wait_31_60,
           wait_61_120
         ) VALUES (
           @day,
           @queueJoined,
           @queueCancelled,
           @queueTimedOut,
           @matchesFound,
           @readyTimedOut,
           @matchesStarted,
           @matchesCompleted,
           @waitMsTotal,
           @waitCount,
           @waitLe5,
           @wait6To15,
           @wait16To30,
           @wait31To60,
           @wait61To120
         )
         ON CONFLICT(day) DO UPDATE SET
           queue_joined = queue_joined + excluded.queue_joined,
           queue_cancelled = queue_cancelled + excluded.queue_cancelled,
           queue_timed_out = queue_timed_out + excluded.queue_timed_out,
           matches_found = matches_found + excluded.matches_found,
           ready_timed_out = ready_timed_out + excluded.ready_timed_out,
           matches_started = matches_started + excluded.matches_started,
           matches_completed = matches_completed + excluded.matches_completed,
           wait_ms_total = wait_ms_total + excluded.wait_ms_total,
           wait_count = wait_count + excluded.wait_count,
           wait_le5 = wait_le5 + excluded.wait_le5,
           wait_6_15 = wait_6_15 + excluded.wait_6_15,
           wait_16_30 = wait_16_30 + excluded.wait_16_30,
           wait_31_60 = wait_31_60 + excluded.wait_31_60,
           wait_61_120 = wait_61_120 + excluded.wait_61_120`
      )
      .run(values);
  }

  private readPeriod(
    where = "",
    parameters: string[] = []
  ): PkUsagePeriod {
    const predicate = where ? `WHERE ${where}` : "";
    const totals = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(players_entered), 0) AS playersEntered,
           COALESCE(SUM(rooms_created), 0) AS roomsCreated,
           COALESCE(SUM(rooms_paired), 0) AS roomsPaired,
           COALESCE(SUM(matches_started), 0) AS matchesStarted,
           COALESCE(SUM(matches_completed), 0) AS matchesCompleted
         FROM pk_usage_daily
         ${predicate}`
      )
      .get(...parameters) as UsageRow;
    const uniquePlayers = where
      ? (
          this.db
            .prepare(
              `SELECT COUNT(DISTINCT player_key) AS count
               FROM pk_usage_daily_players
               ${predicate}`
            )
            .get(...parameters) as { count: number }
        ).count
      : (
          this.db
            .prepare("SELECT COUNT(*) AS count FROM pk_usage_players")
            .get() as { count: number }
        ).count;
    return {
      uniquePlayers,
      playersEntered: totals.playersEntered,
      roomsCreated: totals.roomsCreated,
      roomsPaired: totals.roomsPaired,
      matchesStarted: totals.matchesStarted,
      matchesCompleted: totals.matchesCompleted,
    };
  }

  private readQuickPeriod(
    where = "",
    parameters: string[] = []
  ): PkQuickUsagePeriod {
    const predicate = where ? `WHERE ${where}` : "";
    const totals = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(queue_joined), 0) AS queueJoined,
           COALESCE(SUM(queue_cancelled), 0) AS queueCancelled,
           COALESCE(SUM(queue_timed_out), 0) AS queueTimedOut,
           COALESCE(SUM(matches_found), 0) AS matchesFound,
           COALESCE(SUM(ready_timed_out), 0) AS readyTimedOut,
           COALESCE(SUM(matches_started), 0) AS matchesStarted,
           COALESCE(SUM(matches_completed), 0) AS matchesCompleted,
           COALESCE(SUM(wait_ms_total), 0) AS waitMsTotal,
           COALESCE(SUM(wait_count), 0) AS waitCount,
           COALESCE(SUM(wait_le5), 0) AS waitLe5,
           COALESCE(SUM(wait_6_15), 0) AS wait6To15,
           COALESCE(SUM(wait_16_30), 0) AS wait16To30,
           COALESCE(SUM(wait_31_60), 0) AS wait31To60,
           COALESCE(SUM(wait_61_120), 0) AS wait61To120
         FROM pk_quick_usage_daily
         ${predicate}`
      )
      .get(...parameters) as QuickUsageRow;
    return {
      queueJoined: totals.queueJoined,
      queueCancelled: totals.queueCancelled,
      queueTimedOut: totals.queueTimedOut,
      matchesFound: totals.matchesFound,
      readyTimedOut: totals.readyTimedOut,
      matchesStarted: totals.matchesStarted,
      matchesCompleted: totals.matchesCompleted,
      waitMsTotal: totals.waitMsTotal,
      waitCount: totals.waitCount,
      waitBuckets: {
        le5s: totals.waitLe5,
        s6To15: totals.wait6To15,
        s16To30: totals.wait16To30,
        s31To60: totals.wait31To60,
        s61To120: totals.wait61To120,
      },
    };
  }
}

function waitBucketKey(
  waitMs: number
): "waitLe5" | "wait6To15" | "wait16To30" | "wait31To60" | "wait61To120" {
  if (waitMs <= 5_000) return "waitLe5";
  if (waitMs <= 15_000) return "wait6To15";
  if (waitMs <= 30_000) return "wait16To30";
  if (waitMs <= 60_000) return "wait31To60";
  return "wait61To120";
}

function shanghaiDay(epochMs: number): string {
  const parts = dayFormatter.formatToParts(new Date(epochMs));
  const values = Object.fromEntries(
    parts.map((part) => [part.type, part.value])
  );
  return `${values.year}-${values.month}-${values.day}`;
}
