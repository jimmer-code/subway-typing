import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import {
  clearPracticeRecords,
  getClearedLineIds,
  getUnlockedData,
  recordPlayResult,
} from "./storage";

const values = new Map<string, string>();
const key = "subway-typing:unlocked";
const ride = {
  city: "shenzhen", mode: "adventure" as const, lineId: "1",
  wpm: 160, accuracy: 98, score: 154, timestamp: 1,
  stationsCompleted: 2, totalStations: 2,
};

describe("local practice profile", () => {
  beforeEach(() => {
    values.clear();
    Object.defineProperty(globalThis, "window", { value: {}, configurable: true });
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (name: string) => values.get(name) ?? null,
        setItem: (name: string, value: string) => values.set(name, value),
        removeItem: (name: string) => values.delete(name),
      },
    });
  });

  it("keeps ambiguous legacy scores and migrates known cities exactly once", () => {
    values.set(key, JSON.stringify({
      unlockedStations: ["罗湖"], unlockedLines: ["1", "shenzhen:1"],
      bestScores: { "adventure:1": 400 },
      playHistory: [{ ...ride, city: undefined, wpm: 400 }, ride],
    }));
    assert.deepEqual(getClearedLineIds("shenzhen"), ["1"]);
    assert.deepEqual(getClearedLineIds("beijing"), []);
    assert.equal(getUnlockedData().lines["shenzhen:1"].bestWpm, 160);
    assert.deepEqual(recordPlayResult({ ...ride, wpm: 166 }, ["国贸"], false),
      { scope: "线路", wpmGain: 6, accuracyGain: 0 });
    const data = getUnlockedData();
    assert.equal(JSON.parse(values.get(key)!).version, 2);
    assert.equal(data.bestScores["adventure:1"], 400);
    assert.deepEqual(data.unlockedStations, ["罗湖", "国贸"]);
    assert.equal(data.cities.shenzhen.completions, 2);
    assert.equal(data.playHistory.length, 3);
  });

  it("separates cities and tracks independent bests, ties and full lines", () => {
    assert.equal(recordPlayResult(ride, [], false), null);
    assert.deepEqual(getClearedLineIds("shenzhen"), []);
    assert.equal(recordPlayResult(ride, [], true), null);
    assert.deepEqual(recordPlayResult({ ...ride, accuracy: 99.1, wpm: 120 }, [], true),
      { scope: "线路", wpmGain: 0, accuracyGain: 1.1 });
    recordPlayResult({ ...ride, city: "beijing", wpm: 210 }, [], false);
    assert.deepEqual(getClearedLineIds("shenzhen"), ["1"]);
    assert.deepEqual(getClearedLineIds("beijing"), []);
    assert.deepEqual(getUnlockedData().lines["shenzhen:1"], {
      bestWpm: 160, bestAccuracy: 99.1, completions: 3, stations: 6,
    });
    assert.equal(getUnlockedData().cities.beijing.bestWpm, 210);
  });

  it("counts custom rides and drills once for the city only, beyond history retention", () => {
    for (let index = 0; index < 201; index++) {
      recordPlayResult({ ...ride, practice: index ? "transfer" : "drill", lineId: "" }, [], false);
    }
    recordPlayResult({ ...ride, stationsCompleted: 0, accuracy: 100 }, [], false);
    const data = getUnlockedData();
    assert.equal(data.playHistory.length, 200);
    assert.deepEqual(data.cities.shenzhen, {
      bestWpm: 160, bestAccuracy: 98, completions: 201, stations: 402,
    });
    assert.deepEqual(data.lines, {});
    assert.deepEqual(data.unlockedLines, []);
  });

  it("recovers from invalid data and clears only practice progress", () => {
    values.set(key, "{");
    values.set("subway-typing:theme", "night");
    recordPlayResult(ride, ["罗湖"], true);
    assert.equal(getUnlockedData().cities.shenzhen.completions, 1);
    assert.equal(clearPracticeRecords(), true);
    assert.deepEqual(getUnlockedData().cities, {});
    assert.deepEqual(getClearedLineIds("shenzhen"), []);
    assert.equal(values.get("subway-typing:theme"), "night");
  });
});
