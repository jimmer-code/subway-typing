import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  backfillLeaderboardEntryScope,
  openLeaderboardDb,
  parseBoardKey,
  type LeaderboardDb,
} from "./db";

const databases: LeaderboardDb[] = [];

afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

describe("parseBoardKey", () => {
  it("parses current six-part keys", () => {
    assert.deepEqual(parseBoardKey("r2|human|adventure|shenzhen|all|quanpin"), {
      rulesetVersion: "2",
      arena: "human",
      mode: "adventure",
      city: "shenzhen",
      lineId: "all",
      method: "quanpin",
    });
    assert.deepEqual(parseBoardKey("r1|ai|loop|hongkong|isl|jyutping"), {
      rulesetVersion: "1",
      arena: "ai",
      mode: "loop",
      city: "hongkong",
      lineId: "isl",
      method: "jyutping",
    });
  });

  it("treats legacy five-part keys as the human arena", () => {
    assert.deepEqual(parseBoardKey("r2|adventure|shanghai|all|quanpin"), {
      rulesetVersion: "2",
      arena: "human",
      mode: "adventure",
      city: "shanghai",
      lineId: "all",
      method: "quanpin",
    });
  });

  it("rejects malformed keys", () => {
    assert.equal(parseBoardKey(""), null);
    assert.equal(parseBoardKey("r1|human|loop|shenzhen"), null);
    assert.equal(parseBoardKey("x1|human|loop|shenzhen|1|quanpin"), null);
    assert.equal(parseBoardKey("r1|guest|loop|shenzhen|1|quanpin"), null);
  });
});

describe("backfillLeaderboardEntryScope", () => {
  it("fills denormalized columns from current and legacy board keys", () => {
    const db = openLeaderboardDb(":memory:");
    databases.push(db);
    db.prepare(
      `INSERT INTO players (id, token_hash, public_tag, nickname, created_at, last_seen_at)
       VALUES ('p1', 't1', 'AAAAAA', '乘客', 1, 1)`
    ).run();
    db.prepare(
      `INSERT INTO leaderboard_entries (
        board_key, period, period_key, player_id, scheme, score, base_score, wpm,
        accuracy_x10, stations_completed, target_units, elapsed_ms, achieved_at, status
      ) VALUES
        ('r2|human|adventure|beijing|all|quanpin', 'all', 'all', 'p1', 'xiaohe', 100, 100, 80, 990, 12, 200, 40000, 10, 'visible'),
        ('r1|adventure|guangzhou|all|hanzi', 'all', 'all', 'p1', 'xiaohe', 40, 40, 50, 980, 8, 40, 20000, 11, 'visible')`
    ).run();

    assert.equal(backfillLeaderboardEntryScope(db), 2);

    const rows = db
      .prepare(
        `SELECT board_key, arena, mode, city, line_id, input_method, ruleset_version
         FROM leaderboard_entries
         ORDER BY board_key`
      )
      .all() as Array<{
      board_key: string;
      arena: string;
      mode: string;
      city: string;
      line_id: string;
      input_method: string;
      ruleset_version: string;
    }>;
    assert.deepEqual(rows, [
      {
        board_key: "r1|adventure|guangzhou|all|hanzi",
        arena: "human",
        mode: "adventure",
        city: "guangzhou",
        line_id: "all",
        input_method: "hanzi",
        ruleset_version: "1",
      },
      {
        board_key: "r2|human|adventure|beijing|all|quanpin",
        arena: "human",
        mode: "adventure",
        city: "beijing",
        line_id: "all",
        input_method: "quanpin",
        ruleset_version: "2",
      },
    ]);
    assert.equal(backfillLeaderboardEntryScope(db), 0);
  });
});
