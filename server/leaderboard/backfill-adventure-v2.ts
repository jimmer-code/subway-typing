import {
  adventureRouteIsRanked,
  calculateAdventureScore,
  countAdventureTargetUnits,
} from "../../src/lib/adventure-ranking";
import { getLineData } from "../../src/lib/metro-data";
import type {
  InputMethod,
  ShuangpinScheme,
  Station,
} from "../../src/lib/types";
import { parseBoardKey, type LeaderboardDb } from "./db";
import { resolveRankedStations } from "./scoring";
import { shanghaiWeekKey } from "./week";

const MIGRATION_ID = "adventure-r2-backfill-v1";

interface HistoricalRunRow {
  id: string;
  player_id: string;
  city: string;
  line_id: string;
  route_json: string;
  input_method: InputMethod;
  scheme: ShuangpinScheme;
  consumed_at: number;
  result_json: string;
}

interface HistoricalResult {
  score: number;
  baseScore?: number;
  wpm: number;
  accuracy: number;
  stationsCompleted: number;
  elapsedMs: number;
}

interface BackfilledEntry {
  board_key: string;
  period: "week" | "all";
  period_key: string;
  player_id: string;
  scheme: ShuangpinScheme;
  score: number;
  base_score: number;
  wpm: number;
  accuracy_x10: number;
  stations_completed: number;
  target_units: number;
  elapsed_ms: number;
  achieved_at: number;
  status: "visible";
}

export interface AdventureV2BackfillResult {
  skipped: boolean;
  runsScanned: number;
  eligibleRuns: number;
  entriesWritten: number;
}

function isBetter(candidate: BackfilledEntry, existing: BackfilledEntry): boolean {
  if (candidate.score !== existing.score) return candidate.score > existing.score;
  if (candidate.accuracy_x10 !== existing.accuracy_x10) {
    return candidate.accuracy_x10 > existing.accuracy_x10;
  }
  if (candidate.wpm !== existing.wpm) return candidate.wpm > existing.wpm;
  if (candidate.target_units !== existing.target_units) {
    return candidate.target_units > existing.target_units;
  }
  return candidate.achieved_at < existing.achieved_at;
}

function reconstructHistoricalStations(run: HistoricalRunRow): Station[] {
  const stationNames = JSON.parse(run.route_json) as string[];
  try {
    return resolveRankedStations({
      mode: "adventure",
      city: run.city,
      lineId: run.line_id,
      stationNames,
    });
  } catch {
    const line = getLineData(run.city, run.line_id);
    if (!line || stationNames.length > line.stations.length) {
      throw new Error(`无法重建历史路线 ${run.id}`);
    }

    let best: { stations: Station[]; matches: number } | null = null;
    for (let start = 0; start + stationNames.length <= line.stations.length; start++) {
      const forward = line.stations.slice(start, start + stationNames.length);
      for (const stations of [forward, [...forward].reverse()]) {
        const matches = stations.filter(
          (station, index) => station.name === stationNames[index]
        ).length;
        if (!best || matches > best.matches) best = { stations, matches };
      }
    }

    if (!best || best.matches < stationNames.length - 1) {
      throw new Error(`历史路线与当前站序不一致 ${run.id}`);
    }
    return best.stations;
  }
}

export function backfillAdventureV2(
  db: LeaderboardDb,
  appliedAt: number = Date.now()
): AdventureV2BackfillResult {
  const existingMigration = db
    .prepare("SELECT id FROM leaderboard_migrations WHERE id = ?")
    .get(MIGRATION_ID) as { id: string } | undefined;
  if (existingMigration) {
    return { skipped: true, runsScanned: 0, eligibleRuns: 0, entriesWritten: 0 };
  }

  const runs = db
    .prepare(
      `SELECT id, player_id, city, line_id, route_json, input_method, scheme,
              consumed_at, result_json
       FROM ranked_runs
       WHERE mode = 'adventure'
         AND ruleset_version = '1'
         AND status = 'ranked'
         AND consumed_at IS NOT NULL
         AND route_json IS NOT NULL
         AND result_json IS NOT NULL
       ORDER BY consumed_at ASC, id ASC`
    )
    .all() as HistoricalRunRow[];

  const bestEntries = new Map<string, BackfilledEntry>();
  let eligibleRuns = 0;
  for (const run of runs) {
    const result = JSON.parse(run.result_json) as HistoricalResult;
    const stations = reconstructHistoricalStations(run);
    const targetUnits = countAdventureTargetUnits(
      stations,
      run.input_method,
      run.scheme
    );
    if (!adventureRouteIsRanked(targetUnits, run.input_method)) continue;
    eligibleRuns += 1;

    const baseScore = result.baseScore ?? result.score;
    const score = calculateAdventureScore({
      baseScore,
      elapsedMs: result.elapsedMs,
      targetUnits,
      inputMethod: run.input_method,
    }).score;
    const common = {
      board_key: `r2|adventure|${run.city}|all|${run.input_method}`,
      player_id: run.player_id,
      scheme: run.scheme,
      score,
      base_score: baseScore,
      wpm: result.wpm,
      accuracy_x10: Math.round(result.accuracy * 10),
      stations_completed: result.stationsCompleted,
      target_units: targetUnits,
      elapsed_ms: result.elapsedMs,
      achieved_at: run.consumed_at,
      status: "visible" as const,
    };
    const candidates: BackfilledEntry[] = [
      {
        ...common,
        period: "week",
        period_key: shanghaiWeekKey(run.consumed_at),
      },
      { ...common, period: "all", period_key: "all" },
    ];
    for (const candidate of candidates) {
      const key = [
        candidate.board_key,
        candidate.period,
        candidate.period_key,
        candidate.player_id,
      ].join("\u0000");
      const existing = bestEntries.get(key);
      if (!existing || isBetter(candidate, existing)) {
        bestEntries.set(key, candidate);
      }
    }
  }

  const insertEntry = db.prepare(
    `INSERT INTO leaderboard_entries (
      board_key, period, period_key, player_id, scheme, score, base_score, wpm,
      accuracy_x10, stations_completed, target_units, elapsed_ms, achieved_at, status,
      arena, mode, city, line_id, input_method, ruleset_version
    ) VALUES (
      @board_key, @period, @period_key, @player_id, @scheme, @score, @base_score, @wpm,
      @accuracy_x10, @stations_completed, @target_units, @elapsed_ms, @achieved_at, @status,
      @arena, @mode, @city, @line_id, @input_method, @ruleset_version
    )`
  );

  db.transaction(() => {
    db.prepare("DELETE FROM leaderboard_entries WHERE board_key LIKE 'r2|adventure|%'").run();
    for (const entry of bestEntries.values()) {
      const parsed = parseBoardKey(entry.board_key);
      insertEntry.run({
        ...entry,
        arena: parsed?.arena ?? null,
        mode: parsed?.mode ?? null,
        city: parsed?.city ?? null,
        line_id: parsed?.lineId ?? null,
        input_method: parsed?.method ?? null,
        ruleset_version: parsed?.rulesetVersion ?? null,
      });
    }
    db.prepare(
      `INSERT INTO leaderboard_migrations (id, applied_at, details_json)
       VALUES (?, ?, ?)`
    ).run(
      MIGRATION_ID,
      appliedAt,
      JSON.stringify({
        runsScanned: runs.length,
        eligibleRuns,
        entriesWritten: bestEntries.size,
      })
    );
  })();

  return {
    skipped: false,
    runsScanned: runs.length,
    eligibleRuns,
    entriesWritten: bestEntries.size,
  };
}
