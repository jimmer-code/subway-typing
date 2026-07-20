import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  ADVENTURE_MIN_TARGET_UNITS,
  countAdventureTargetUnits,
} from "../../src/lib/adventure-ranking";
import { getLineData } from "../../src/lib/metro-data";
import { backfillAdventureV2 } from "./backfill-adventure-v2";
import { openLeaderboardDb, type LeaderboardDb } from "./db";
import { shanghaiWeekKey } from "./week";

const databases: LeaderboardDb[] = [];

afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

describe("adventure r2 backfill", () => {
  it("recomputes every ranked r1 run, reselects personal bests, and preserves r1", () => {
    const db = openLeaderboardDb(":memory:");
    databases.push(db);
    const line = getLineData("shenzhen", "1");
    assert.ok(line);

    let qualifyingCount = 2;
    while (
      countAdventureTargetUnits(
        line.stations.slice(0, qualifyingCount),
        "quanpin",
        "xiaohe",
        "compact"
      ) < ADVENTURE_MIN_TARGET_UNITS.quanpin
    ) {
      qualifyingCount += 1;
    }
    const fastRoute = line.stations.slice(0, qualifyingCount);
    const longRoute = line.stations.slice(0, qualifyingCount + 8);
    const shortRoute = line.stations.slice(0, 2);
    const achievedAt = Date.UTC(2026, 6, 15, 8, 0, 0);

    db.prepare(
      `INSERT INTO players (
        id, token_hash, public_tag, nickname, created_at, last_seen_at
      ) VALUES (?, ?, ?, ?, ?, ?)`
    ).run("player-1", "token-1", "ABC123", "早班车", achievedAt, achievedAt);

    const insertRun = db.prepare(
      `INSERT INTO ranked_runs (
        id, player_id, board_key, mode, city, line_id, route_json,
        input_method, scheme, ruleset_version, issued_at, expires_at,
        consumed_at, status, result_json
      ) VALUES (?, 'player-1', 'r1|adventure|shenzhen|all|quanpin',
        'adventure', 'shenzhen', '1', ?, 'quanpin', 'xiaohe', '1',
        ?, ?, ?, 'ranked', ?)`
    );
    const insertHistoricalRun = (
      id: string,
      route: typeof fastRoute,
      result: {
        score: number;
        wpm: number;
        accuracy: number;
        elapsedMs: number;
      },
      offset: number
    ) => {
      insertRun.run(
        id,
        JSON.stringify(route.map((station) => station.name)),
        achievedAt + offset - 60_000,
        achievedAt + offset + 45 * 60_000,
        achievedAt + offset,
        JSON.stringify({
          ...result,
          stationsCompleted: route.length,
        })
      );
    };
    insertHistoricalRun(
      "run-long",
      longRoute,
      { score: 200, wpm: 210, accuracy: 98, elapsedMs: 80_000 },
      0
    );
    insertHistoricalRun(
      "run-fast",
      fastRoute,
      { score: 400, wpm: 410, accuracy: 99, elapsedMs: 40_000 },
      1_000
    );
    insertHistoricalRun(
      "run-short",
      shortRoute,
      { score: 1_000, wpm: 1_000, accuracy: 100, elapsedMs: 3_000 },
      2_000
    );

    db.prepare(
      `INSERT INTO leaderboard_entries (
        board_key, period, period_key, player_id, scheme, score, base_score,
        wpm, accuracy_x10, stations_completed, target_units, elapsed_ms,
        achieved_at, status
      ) VALUES (
        'r1|adventure|shenzhen|all|quanpin', 'all', 'all', 'player-1',
        'xiaohe', 200, 200, 210, 980, ?, 0, 80000, ?, 'visible'
      )`
    ).run(longRoute.length, achievedAt);

    const result = backfillAdventureV2(db, achievedAt + 10_000);
    assert.deepEqual(result, {
      skipped: false,
      runsScanned: 3,
      eligibleRuns: 2,
      entriesWritten: 2,
    });

    const r1 = db
      .prepare(
        "SELECT score, stations_completed FROM leaderboard_entries WHERE board_key LIKE 'r1|adventure|%'"
      )
      .get() as { score: number; stations_completed: number };
    assert.deepEqual(r1, { score: 200, stations_completed: longRoute.length });

    const r2 = db
      .prepare(
        `SELECT period, period_key, score, base_score, stations_completed,
                target_units
         FROM leaderboard_entries
         WHERE board_key = 'r2|adventure|shenzhen|all|quanpin'
         ORDER BY period ASC`
      )
      .all() as Array<{
      period: string;
      period_key: string;
      score: number;
      base_score: number;
      stations_completed: number;
      target_units: number;
    }>;
    assert.equal(r2.length, 2);
    assert.equal(r2[0].base_score, 400);
    assert.equal(r2[0].stations_completed, fastRoute.length);
    assert.ok(r2[0].target_units >= ADVENTURE_MIN_TARGET_UNITS.quanpin);
    assert.equal(
      r2.find((entry) => entry.period === "week")?.period_key,
      shanghaiWeekKey(achievedAt + 1_000)
    );

    assert.deepEqual(backfillAdventureV2(db), {
      skipped: true,
      runsScanned: 0,
      eligibleRuns: 0,
      entriesWritten: 0,
    });
  });
});
