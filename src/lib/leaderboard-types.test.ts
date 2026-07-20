import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  leaderboardArena,
  type RankedSubmissionState,
} from "./leaderboard-types";

describe("leaderboardArena", () => {
  it("uses the server-accepted arena after an automatic redirect", () => {
    const accepted: RankedSubmissionState = {
      status: "accepted",
      result: {
        status: "ranked",
        arena: "ai",
        score: 700,
        baseScore: 700,
        wpm: 700,
        accuracy: 100,
        stationsCompleted: 30,
        targetUnits: 0,
        elapsedMs: 60_000,
        player: { nickname: "乘客", tag: "0001" },
        botName: "auto-redirected",
        personalBest: { week: true, allTime: true },
        ranks: { week: 1, allTime: 1 },
      },
    };

    assert.equal(leaderboardArena("human", accepted), "ai");
  });
});
