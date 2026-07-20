import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PkHealth } from "../../src/lib/pk-types";
import { openLeaderboardDb } from "../leaderboard/db";
import { PkUsageStore } from "./usage-store";

const live: PkHealth = {
  status: "ok",
  rooms: 1,
  connections: 2,
  activePlayers: 2,
  playingRooms: 1,
  queuedPlayers: 0,
  matchedReadyRooms: 0,
  maxRooms: 100,
  maxConnections: 200,
};

describe("PK usage store", () => {
  it("persists live-independent daily and all-time usage totals", () => {
    let now = Date.parse("2026-07-17T04:00:00.000Z");
    const db = openLeaderboardDb(":memory:");
    const store = new PkUsageStore(db, { now: () => now });

    store.recordRoomCreated("host-key");
    store.recordRoomPaired("guest-key");
    store.recordMatchStarted();
    store.recordMatchCompleted();
    store.recordRoomCreated("host-key");

    assert.deepEqual(store.snapshot(live).today, {
      uniquePlayers: 2,
      playersEntered: 3,
      roomsCreated: 2,
      roomsPaired: 1,
      matchesStarted: 1,
      matchesCompleted: 1,
    });

    now += 7 * 24 * 60 * 60 * 1_000;
    const restartedStore = new PkUsageStore(db, { now: () => now });
    restartedStore.recordRoomCreated("new-player");
    const snapshot = restartedStore.snapshot({ ...live, rooms: 0 });

    assert.equal(snapshot.today.uniquePlayers, 1);
    assert.equal(snapshot.last7Days.uniquePlayers, 1);
    assert.deepEqual(snapshot.allTime, {
      uniquePlayers: 3,
      playersEntered: 4,
      roomsCreated: 3,
      roomsPaired: 1,
      matchesStarted: 1,
      matchesCompleted: 1,
    });
    assert.equal(snapshot.live.rooms, 0);
    assert.equal(snapshot.timezone, "Asia/Shanghai");
    assert.equal(snapshot.uniquePlayersAreApproximate, true);
    db.close();
  });

  it("aggregates quick usage with wait-time buckets", () => {
    const now = Date.parse("2026-07-17T04:00:00.000Z");
    const db = openLeaderboardDb(":memory:");
    const store = new PkUsageStore(db, { now: () => now });

    store.recordQuickQueueJoined("player-a");
    store.recordQuickQueueJoined("player-b");
    store.recordQuickQueueCancelled();
    store.recordQuickQueueTimedOut();
    store.recordQuickMatchFound(5_000);
    store.recordQuickMatchFound(5_001);
    store.recordQuickMatchFound(15_000);
    store.recordQuickMatchFound(15_001);
    store.recordQuickMatchFound(30_000);
    store.recordQuickMatchFound(30_001);
    store.recordQuickMatchFound(60_000);
    store.recordQuickMatchFound(60_001);
    store.recordQuickReadyTimedOut();
    store.recordQuickMatchStarted();
    store.recordQuickMatchCompleted();

    const snapshot = store.snapshot(live);
    const expectedToday = {
      queueJoined: 2,
      queueCancelled: 1,
      queueTimedOut: 1,
      matchesFound: 8,
      readyTimedOut: 1,
      matchesStarted: 1,
      matchesCompleted: 1,
      waitMsTotal: 220_004,
      waitCount: 8,
      waitBuckets: {
        le5s: 1,
        s6To15: 2,
        s16To30: 2,
        s31To60: 2,
        s61To120: 1,
      },
    };
    assert.deepEqual(snapshot.quick.today, expectedToday);
    assert.deepEqual(snapshot.quick.last7Days, expectedToday);
    assert.deepEqual(snapshot.quick.allTime, expectedToday);

    // Queue joins also register players and count as players entered.
    assert.equal(snapshot.today.playersEntered, 2);
    assert.equal(snapshot.today.uniquePlayers, 2);
    assert.equal(snapshot.today.roomsCreated, 0);
    assert.equal(snapshot.today.matchesStarted, 0);
    db.close();
  });

  it("keeps quick all-time totals across day boundaries", () => {
    let now = Date.parse("2026-07-17T04:00:00.000Z");
    const db = openLeaderboardDb(":memory:");
    const store = new PkUsageStore(db, { now: () => now });
    store.recordQuickQueueJoined("player-a");
    store.recordQuickMatchFound(2_000);
    store.recordQuickMatchStarted();
    store.recordQuickMatchCompleted();

    now += 7 * 24 * 60 * 60 * 1_000;
    const restartedStore = new PkUsageStore(db, { now: () => now });
    const snapshot = restartedStore.snapshot(live);

    assert.equal(snapshot.quick.today.queueJoined, 0);
    assert.equal(snapshot.quick.today.matchesFound, 0);
    assert.equal(snapshot.quick.today.waitCount, 0);
    assert.equal(snapshot.quick.last7Days.queueJoined, 0);
    assert.deepEqual(snapshot.quick.allTime, {
      queueJoined: 1,
      queueCancelled: 0,
      queueTimedOut: 0,
      matchesFound: 1,
      readyTimedOut: 0,
      matchesStarted: 1,
      matchesCompleted: 1,
      waitMsTotal: 2_000,
      waitCount: 1,
      waitBuckets: {
        le5s: 1,
        s6To15: 0,
        s16To30: 0,
        s31To60: 0,
        s61To120: 0,
      },
    });
    db.close();
  });
});
