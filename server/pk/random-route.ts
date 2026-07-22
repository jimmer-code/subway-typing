import { randomInt } from "node:crypto";
import { CITY_ORDER, getCityData } from "../../src/lib/metro-data";
import {
  PK_DURATION_SECONDS,
  type PkRoomConfig,
} from "../../src/lib/pk-types";
import { getStationTarget } from "../../src/lib/typing-engine";
import { inputMethodIsAvailable } from "../../src/lib/input-method";

export const QUICK_ROUTE_MIN_CHARS = 219;

export interface QuickRoutePoolEntry {
  city: string;
  lineIds: string[];
}

/**
 * Eligible lines are recomputed from the canonical city data: a line
 * qualifies when its stations' quanpin targets total at least minChars.
 */
export function buildQuickRoutePool(
  minChars = QUICK_ROUTE_MIN_CHARS
): QuickRoutePoolEntry[] {
  const pool: QuickRoutePoolEntry[] = [];
  for (const { id: city } of CITY_ORDER) {
    // 快速匹配仍是跨中国城市的全拼池；伦敦英文局可由好友房创建。
    if (!inputMethodIsAvailable(city, "quanpin")) continue;
    const data = getCityData(city);
    if (!data) continue;
    const lineIds = data.lines
      .filter(
        (line) =>
          line.stations.reduce(
            (total, station) =>
              total + getStationTarget(station, "quanpin", "xiaohe").length,
            0
          ) >= minChars
      )
      .map((line) => line.id);
    if (lineIds.length > 0) pool.push({ city, lineIds });
  }
  return pool;
}

/**
 * Uniform city first, then uniform line inside the city, so cities with
 * many lines are not favored. rand defaults to crypto.randomInt (no modulo
 * bias) and can be injected in tests.
 */
export function pickQuickRouteConfig(
  pool: QuickRoutePoolEntry[],
  rand: (max: number) => number = (max) => randomInt(max)
): PkRoomConfig {
  if (pool.length === 0) {
    throw new Error("quick route pool is empty");
  }
  const entry = pool[rand(pool.length)];
  const lineId = entry.lineIds[rand(entry.lineIds.length)];
  return {
    city: entry.city,
    lineId,
    inputMethod: "quanpin",
    shuangpinScheme: "xiaohe",
    durationSeconds: PK_DURATION_SECONDS,
  };
}
