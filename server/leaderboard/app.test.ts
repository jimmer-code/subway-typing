import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { afterEach, describe, it } from "node:test";
import {
  ADVENTURE_MIN_TARGET_UNITS,
  countAdventureTargetUnits,
} from "../../src/lib/adventure-ranking";
import { getCityData, getLineData } from "../../src/lib/metro-data";
import { getStationTarget } from "../../src/lib/typing-engine";
import type {
  LeaderboardResponse,
  RankedFinishResult,
  RankedInputEvent,
  RankedRun,
} from "../../src/lib/leaderboard-types";
import { createLeaderboardApp, shanghaiWeekKey } from "./app";
import { openLeaderboardDb, type LeaderboardDb } from "./db";

const databases: LeaderboardDb[] = [];

afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

function setup() {
  const db = openLeaderboardDb(":memory:");
  databases.push(db);
  let timestamp = Date.UTC(2026, 6, 15, 4, 0, 0);
  const app = createLeaderboardApp({
    db,
    now: () => timestamp,
    disableRateLimits: true,
  });
  return {
    app,
    db,
    advance(ms: number) {
      timestamp += ms;
    },
  };
}

const TEST_NOW = Date.UTC(2026, 6, 15, 4, 0, 0);

function insertPlayer(
  db: LeaderboardDb,
  id: string,
  tag: string,
  nickname: string
) {
  db.prepare(
    `INSERT INTO players (id, token_hash, public_tag, nickname, created_at, last_seen_at)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, `hash-${id}`, tag, nickname, TEST_NOW, TEST_NOW);
}

function insertVisibleEntry(
  db: LeaderboardDb,
  input: {
    playerId: string;
    arena?: "human" | "ai";
    mode: "loop" | "adventure";
    city: string;
    lineId: string;
    method?: string;
    rulesetVersion: string;
    period?: "week" | "all";
    periodKey?: string;
    score: number;
    wpm?: number;
    accuracyX10?: number;
    stations?: number;
    targetUnits?: number;
    achievedAt?: number;
    status?: string;
  }
) {
  const arena = input.arena ?? "human";
  const method = input.method ?? "quanpin";
  const period = input.period ?? "all";
  const periodKeyValue =
    input.periodKey ?? (period === "week" ? shanghaiWeekKey(TEST_NOW) : "all");
  const boardKey = `r${input.rulesetVersion}|${arena}|${input.mode}|${input.city}|${input.lineId}|${method}`;
  db.prepare(
    `INSERT INTO leaderboard_entries (
      board_key, period, period_key, player_id, scheme, score, base_score, wpm,
      accuracy_x10, stations_completed, target_units, elapsed_ms, achieved_at, status,
      arena, mode, city, line_id, input_method, ruleset_version
    ) VALUES (
      @board_key, @period, @period_key, @player_id, 'xiaohe', @score, @score, @wpm,
      @accuracy_x10, @stations_completed, @target_units, 40000, @achieved_at, @status,
      @arena, @mode, @city, @line_id, @input_method, @ruleset_version
    )`
  ).run({
    board_key: boardKey,
    period,
    period_key: periodKeyValue,
    player_id: input.playerId,
    score: input.score,
    wpm: input.wpm ?? 80,
    accuracy_x10: input.accuracyX10 ?? 990,
    stations_completed: input.stations ?? 10,
    target_units: input.targetUnits ?? (input.mode === "adventure" ? 200 : 0),
    achieved_at: input.achievedAt ?? TEST_NOW,
    status: input.status ?? "visible",
    arena,
    mode: input.mode,
    city: input.city,
    line_id: input.lineId,
    input_method: method,
    ruleset_version: input.rulesetVersion,
  });
}

async function createRun(
  app: ReturnType<typeof createLeaderboardApp>,
  existingCookie?: string
) {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (existingCookie) headers.Cookie = existingCookie;
  const response = await app.request("/api/leaderboard/v1/runs", {
    method: "POST",
    headers,
    body: JSON.stringify({
      city: "shenzhen",
      lineId: "1",
      mode: "loop",
      inputMethod: "quanpin",
    }),
  });
  assert.equal(response.status, 201);
  const cookie =
    response.headers.get("set-cookie")?.split(";")[0] ?? existingCookie;
  assert.ok(cookie);
  return {
    cookie,
    run: (await response.json()) as RankedRun,
  };
}

async function createAdventureRun(
  app: ReturnType<typeof createLeaderboardApp>,
  stationNames: string[]
) {
  const response = await app.request("/api/leaderboard/v1/runs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        city: "shenzhen",
        lineId: "1",
        mode: "adventure",
        arena: "ai",
        inputMethod: "quanpin",
        stationNames,
      }),
  });
  assert.equal(response.status, 201);
  const cookie = response.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie);
  const run = (await response.json()) as RankedRun;
  assert.equal(run.mode, "adventure");
  return { cookie, run };
}

function solvePow(challenge: string): string {
  for (let nonce = 0; ; nonce++) {
    const hash = createHash("sha256")
      .update(`${challenge}:${nonce}`)
      .digest("hex");
    if (hash.startsWith("0")) return String(nonce);
  }
}

function stationEvents(stationCount: number): RankedInputEvent[] {
  const line = getLineData("shenzhen", "1");
  assert.ok(line);
  let atMs = 1_000;
  const events: RankedInputEvent[] = [];
  for (const station of line.stations.slice(0, stationCount)) {
    const target = getStationTarget(station, "quanpin", "xiaohe");
    for (const value of target) {
      events.push({ atMs, type: "key", value });
      atMs += 100;
    }
  }
  return events;
}

function firstStationEvents(): RankedInputEvent[] {
  return stationEvents(1);
}

function fullLineEvents(intervalMs: number, startMs = 1_000): RankedInputEvent[] {
  const line = getLineData("shenzhen", "1");
  assert.ok(line);
  let atMs = startMs;
  const events: RankedInputEvent[] = [];
  for (const station of line.stations) {
    const target = getStationTarget(station, "quanpin", "xiaohe");
    for (const value of target) {
      events.push({ atMs, type: "key", value });
      atMs += intervalMs;
    }
  }
  return events;
}

function adventureEvents(
  stationNames: string[],
  intervalMs: number
): RankedInputEvent[] {
  const line = getLineData("shenzhen", "1");
  assert.ok(line);
  let atMs = 500;
  const events: RankedInputEvent[] = [];
  for (const stationName of stationNames) {
    const station = line.stations.find((item) => item.name === stationName);
    assert.ok(station);
    const target = getStationTarget(station, "quanpin", "xiaohe");
    for (const value of target) {
      events.push({ atMs, type: "key", value });
      atMs += intervalMs;
    }
  }
  return events;
}

function qualifyingAdventureRoute(extraStations = 0): string[] {
  const line = getLineData("shenzhen", "1");
  assert.ok(line);
  for (let count = 2; count <= line.stations.length; count++) {
    const stations = line.stations.slice(0, count);
    const units = countAdventureTargetUnits(stations, "quanpin", "xiaohe");
    if (
      units >= ADVENTURE_MIN_TARGET_UNITS.quanpin &&
      count + extraStations <= line.stations.length
    ) {
      return line.stations
        .slice(0, count + extraStations)
        .map((station) => station.name);
    }
  }
  throw new Error("深圳 1 号线没有满足测试门槛的路线");
}

describe("leaderboard API", () => {
  it("advertises the current leaderboard ruleset versions", async () => {
    const { app } = setup();
    const response = await app.request("/api/leaderboard/v1/health");
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      status: "ok",
      rulesetVersion: "1",
      rulesetVersions: { loop: "1", adventure: "2" },
    });
  });

  it("supports a replayed Hong Kong Jyutping board and rejects it elsewhere", async () => {
    const { app, advance } = setup();
    const create = await app.request("/api/leaderboard/v1/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        city: "hongkong",
        lineId: "isl",
        mode: "loop",
        inputMethod: "jyutping",
      }),
    });
    assert.equal(create.status, 201);
    const cookie = create.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);
    const run = (await create.json()) as RankedRun;
    const line = getLineData("hongkong", "isl");
    assert.ok(line);
    const target = getStationTarget(line.stations[0], "jyutping", "xiaohe");
    const events = [...target].map((value, index) => ({
      atMs: 1_000 + index * 100,
      type: "key" as const,
      value,
    }));
    advance(60_100);

    const finish = await app.request(
      `/api/leaderboard/v1/runs/${run.runId}/finish`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          "Idempotency-Key": "finish-hk-jyutping-0001",
        },
        body: JSON.stringify({ events }),
      }
    );
    assert.equal(finish.status, 200);

    const board = await app.request(
      "/api/leaderboard/v1/entries?city=hongkong&lineId=isl&method=jyutping&period=week&limit=50"
    );
    assert.equal(board.status, 200);
    assert.equal(
      ((await board.json()) as LeaderboardResponse).totalPlayers,
      1
    );

    const unsupported = await app.request("/api/leaderboard/v1/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        city: "shenzhen",
        lineId: "1",
        mode: "loop",
        inputMethod: "jyutping",
      }),
    });
    assert.equal(unsupported.status, 422);
  });

  it("replays London English boards and rejects English elsewhere", async () => {
    const { app, advance } = setup();
    const create = await app.request("/api/leaderboard/v1/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        city: "london",
        lineId: "bakerloo",
        mode: "loop",
        inputMethod: "english",
      }),
    });
    assert.equal(create.status, 201);
    const cookie = create.headers.get("set-cookie")?.split(";")[0];
    assert.ok(cookie);
    const run = (await create.json()) as RankedRun;
    const line = getLineData("london", "bakerloo");
    assert.ok(line);
    const target = getStationTarget(line.stations[0], "english", "xiaohe");
    assert.ok(target.includes(" "));
    const events = [...target].map((value, index) => ({
      atMs: 1_000 + index * 100,
      type: "key" as const,
      value,
    }));
    advance(60_100);

    const finish = await app.request(
      `/api/leaderboard/v1/runs/${run.runId}/finish`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          "Idempotency-Key": "finish-london-english-0001",
        },
        body: JSON.stringify({ events }),
      }
    );
    assert.equal(finish.status, 200);

    const board = await app.request(
      "/api/leaderboard/v1/entries?city=london&lineId=bakerloo&method=english&period=week&limit=50"
    );
    assert.equal(board.status, 200);
    assert.equal(
      ((await board.json()) as LeaderboardResponse).totalPlayers,
      1
    );

    const unsupported = await app.request("/api/leaderboard/v1/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        city: "shenzhen",
        lineId: "1",
        mode: "loop",
        inputMethod: "english",
      }),
    });
    assert.equal(unsupported.status, 422);
  });

  it("protects a result that switches from the human arena to AI with proof of work", async () => {
    const { app, advance } = setup();
    const { cookie, run } = await createRun(app);
    assert.ok(run.powChallenge);
    advance(60_100);

    const finish = await app.request(
      `/api/leaderboard/v1/runs/${run.runId}/finish`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          "Idempotency-Key": "finish-ai-pow-0001",
        },
        body: JSON.stringify({ events: firstStationEvents(), arena: "ai" }),
      }
    );

    assert.equal(finish.status, 422);
    assert.equal(
      ((await finish.json()) as { error: { code: string } }).error.code,
      "pow_failed"
    );
  });

  it("persists the bot name when a result is submitted to the AI board", async () => {
    const { app, advance } = setup();
    const { cookie, run } = await createRun(app);
    assert.ok(run.powChallenge);
    advance(60_100);

    const finish = await app.request(
      `/api/leaderboard/v1/runs/${run.runId}/finish`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          "Idempotency-Key": "finish-ai-name-0001",
        },
        body: JSON.stringify({
          events: firstStationEvents(),
          arena: "ai",
          botName: "测试机器人",
          powSolution: solvePow(run.powChallenge),
        }),
      }
    );

    assert.equal(finish.status, 200);
    const board = await app.request(
      "/api/leaderboard/v1/entries?arena=ai&city=shenzhen&lineId=1&method=quanpin&period=week&limit=50"
    );
    const leaderboard = (await board.json()) as LeaderboardResponse;
    assert.equal(leaderboard.items[0].botName, "测试机器人");
  });

  it("claims a better AI result when the player already has a human entry", async () => {
    const { app, advance } = setup();
    const first = await createRun(app);
    advance(60_100);
    const humanFinish = await app.request(
      `/api/leaderboard/v1/runs/${first.run.runId}/finish`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: first.cookie,
          "Idempotency-Key": "claim-human-old-0001",
        },
        body: JSON.stringify({ events: firstStationEvents() }),
      }
    );
    assert.equal(humanFinish.status, 200);

    const second = await createRun(app, first.cookie);
    assert.ok(second.run.powChallenge);
    const aiEvents = stationEvents(2);
    advance(60_100);
    const aiFinish = await app.request(
      `/api/leaderboard/v1/runs/${second.run.runId}/finish`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: second.cookie,
          "Idempotency-Key": "claim-human-new-0002",
        },
        body: JSON.stringify({
          events: aiEvents,
          arena: "ai",
          botName: "误选AI",
          powSolution: solvePow(second.run.powChallenge),
        }),
      }
    );
    assert.equal(aiFinish.status, 200);

    const claim = await app.request("/api/leaderboard/v1/me/claim-human", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: first.cookie,
      },
      body: JSON.stringify({
        mode: "loop",
        city: "shenzhen",
        lineId: "1",
        method: "quanpin",
        period: "all",
      }),
    });

    assert.equal(claim.status, 200);
    assert.deepEqual(await claim.json(), { moved: 2 });

    const aiBoard = await app.request(
      "/api/leaderboard/v1/entries?arena=ai&city=shenzhen&lineId=1&method=quanpin&period=week&limit=50"
    );
    const humanBoard = await app.request(
      "/api/leaderboard/v1/entries?city=shenzhen&lineId=1&method=quanpin&period=week&limit=50"
    );
    assert.equal(
      ((await aiBoard.json()) as LeaderboardResponse).totalPlayers,
      0
    );
    assert.equal(
      ((await humanBoard.json()) as LeaderboardResponse).items[0].score,
      aiEvents.length
    );
  });

  it("redirects an impossible-speed human result to the AI board", async () => {
    const { app, advance } = setup();
    const { cookie, run } = await createRun(app);
    const events = fullLineEvents(10);
    advance(events.at(-1)!.atMs + 100);

    const finish = await app.request(
      `/api/leaderboard/v1/runs/${run.runId}/finish`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          "Idempotency-Key": "auto-redirect-0001",
        },
        body: JSON.stringify({ events }),
      }
    );

    assert.equal(finish.status, 200);
    const result = (await finish.json()) as RankedFinishResult;
    assert.equal(result.status, "ranked");
    assert.equal(result.arena, "ai");
    assert.deepEqual(result.ranks, { week: 1, allTime: 1 });

    const board = await app.request(
      "/api/leaderboard/v1/entries?arena=ai&city=shenzhen&lineId=1&method=quanpin&period=week&limit=50"
    );
    assert.equal(board.status, 200);
    const leaderboard = (await board.json()) as LeaderboardResponse;
    assert.equal(leaderboard.totalPlayers, 1);
  });

  it("quarantines an impossibly fast completion instead of publishing it to AI", async () => {
    const { app, advance } = setup();
    const { cookie, run } = await createRun(app);
    const events = fullLineEvents(1, 1);
    advance(1_000);

    const finish = await app.request(
      `/api/leaderboard/v1/runs/${run.runId}/finish`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          "Idempotency-Key": "quarantine-fast-0001",
        },
        body: JSON.stringify({ events }),
      }
    );

    assert.equal(finish.status, 200);
    const result = (await finish.json()) as RankedFinishResult;
    assert.equal(result.status, "quarantined");
    assert.equal(result.arena, "human");
    assert.deepEqual(result.ranks, { week: null, allTime: null });

    const board = await app.request(
      "/api/leaderboard/v1/entries?arena=ai&city=shenzhen&lineId=1&method=quanpin&period=week&limit=50"
    );
    const leaderboard = (await board.json()) as LeaderboardResponse;
    assert.equal(leaderboard.totalPlayers, 0);
  });

  it("replays events server-side, ranks the result, and ignores forged score fields", async () => {
    const { app, advance } = setup();
    const { cookie, run } = await createRun(app);
    const events = firstStationEvents();
    advance(60_100);

    const finish = await app.request(
      `/api/leaderboard/v1/runs/${run.runId}/finish`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          "Idempotency-Key": "test-finish-0001",
        },
        body: JSON.stringify({ events, score: 999_999, wpm: 999_999 }),
      }
    );
    assert.equal(finish.status, 200);
    const result = (await finish.json()) as RankedFinishResult;
    assert.equal(result.status, "ranked");
    assert.equal(result.score, events.length);
    assert.equal(result.baseScore, events.length);
    assert.equal(result.targetUnits, 0);
    assert.equal(result.wpm, events.length);
    assert.deepEqual(result.ranks, { week: 1, allTime: 1 });

    const board = await app.request(
      "/api/leaderboard/v1/entries?city=shenzhen&lineId=1&method=quanpin&period=week&limit=50"
    );
    assert.equal(board.status, 200);
    const leaderboard = (await board.json()) as LeaderboardResponse;
    assert.equal(leaderboard.totalPlayers, 1);
    assert.equal(leaderboard.items[0].score, events.length);
    assert.equal(leaderboard.items[0].rank, 1);
  });

  it("returns the cached response for the same idempotency key and rejects a different retry", async () => {
    const { app, advance } = setup();
    const { cookie, run } = await createRun(app);
    advance(60_100);
    const request = (idempotencyKey: string) =>
      app.request(`/api/leaderboard/v1/runs/${run.runId}/finish`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({ events: firstStationEvents() }),
      });

    const first = await request("same-key-0001");
    const firstBody = await first.text();
    const repeated = await request("same-key-0001");
    assert.equal(repeated.status, 200);
    assert.equal(await repeated.text(), firstBody);

    const conflicting = await request("different-key-0002");
    assert.equal(conflicting.status, 409);
    assert.equal(
      ((await conflicting.json()) as { error: { code: string } }).error.code,
      "run_already_finished"
    );
  });

  it("updates an anonymous nickname without changing the public player tag", async () => {
    const { app } = setup();
    const { cookie, run } = await createRun(app);
    const update = await app.request("/api/leaderboard/v1/me", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ nickname: "深圳通勤王" }),
    });
    assert.equal(update.status, 200);
    const body = (await update.json()) as {
      player: { nickname: string; tag: string };
    };
    assert.equal(body.player.nickname, "深圳通勤王");
    assert.equal(body.player.tag, run.player.tag);
  });

  it("keeps adventure rankings separate and orders v2 by journey score", async () => {
    const { app, advance } = setup();
    const shorterRoute = qualifyingAdventureRoute();
    const longerRoute = qualifyingAdventureRoute(8);

    const longer = await createAdventureRun(app, longerRoute);
    const longerEvents = adventureEvents(longerRoute, 500);
    advance(longerEvents.at(-1)!.atMs + 100);
    const longerFinish = await app.request(
      `/api/leaderboard/v1/runs/${longer.run.runId}/finish`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: longer.cookie,
          "Idempotency-Key": "adventure-longer-0001",
        },
        body: JSON.stringify({ events: longerEvents, powSolution: solvePow(longer.run.powChallenge!) }),
      }
    );
    assert.equal(longerFinish.status, 200);

    const shorter = await createAdventureRun(app, shorterRoute);
    const shorterEvents = adventureEvents(shorterRoute, 70);
    advance(shorterEvents.at(-1)!.atMs + 100);
    const shorterFinish = await app.request(
      `/api/leaderboard/v1/runs/${shorter.run.runId}/finish`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: shorter.cookie,
          "Idempotency-Key": "adventure-shorter-0002",
        },
        body: JSON.stringify({ events: shorterEvents, powSolution: solvePow(shorter.run.powChallenge!) }),
      }
    );
    assert.equal(shorterFinish.status, 200);

    const boardResponse = await app.request(
      "/api/leaderboard/v1/entries?arena=ai&mode=adventure&city=shenzhen&method=quanpin&period=week&limit=50"
    );
    assert.equal(boardResponse.status, 200);
    const board = (await boardResponse.json()) as LeaderboardResponse;
    assert.equal(board.board.mode, "adventure");
    assert.equal(board.board.rulesetVersion, "2");
    assert.equal(board.board.lineId, "all");
    assert.equal(board.items[0].stationsCompleted, shorterRoute.length);
    assert.equal(board.items[1].stationsCompleted, longerRoute.length);
    assert.ok(board.items[0].score > board.items[1].score);
    assert.ok(board.items[0].baseScore > board.items[1].baseScore);
    assert.ok(board.items[0].targetUnits >= ADVENTURE_MIN_TARGET_UNITS.quanpin);

    const firstPageResponse = await app.request(
      "/api/leaderboard/v1/entries?arena=ai&mode=adventure&city=shenzhen&method=quanpin&period=week&limit=1"
    );
    const firstPage = (await firstPageResponse.json()) as LeaderboardResponse;
    assert.ok(firstPage.nextCursor);
    const secondPageResponse = await app.request(
      `/api/leaderboard/v1/entries?arena=ai&mode=adventure&city=shenzhen&method=quanpin&period=week&limit=1&cursor=${encodeURIComponent(firstPage.nextCursor)}`
    );
    const secondPage = (await secondPageResponse.json()) as LeaderboardResponse;
    assert.equal(secondPage.items[0].rank, 2);
    assert.equal(secondPage.items[0].stationsCompleted, longerRoute.length);
  });

  it("keeps short adventure routes as unranked practice", async () => {
    const { app } = setup();
    const line = getLineData("shenzhen", "1");
    assert.ok(line);
    const response = await app.request("/api/leaderboard/v1/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        city: "shenzhen",
        lineId: "1",
        mode: "adventure",
        inputMethod: "quanpin",
        stationNames: line.stations.slice(0, 2).map((station) => station.name),
      }),
    });
    assert.equal(response.status, 422);
    const body = (await response.json()) as {
      error: { code: string; details: { minimumTargetUnits: number } };
    };
    assert.equal(body.error.code, "adventure_route_too_short");
    assert.equal(
      body.error.details.minimumTargetUnits,
      ADVENTURE_MIN_TARGET_UNITS.quanpin
    );
  });

  it("rejects incomplete or non-contiguous adventure journeys", async () => {
    const { app, advance } = setup();
    const line = getLineData("shenzhen", "1");
    assert.ok(line);
    const invalidCreate = await app.request("/api/leaderboard/v1/runs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        city: "shenzhen",
        lineId: "1",
        mode: "adventure",
        inputMethod: "quanpin",
        stationNames: [line.stations[0].name, line.stations[2].name],
      }),
    });
    assert.equal(invalidCreate.status, 422);

    const route = qualifyingAdventureRoute();
    const { cookie, run } = await createAdventureRun(app, route);
    const partialEvents = adventureEvents([route[0]], 100);
    advance(partialEvents.at(-1)!.atMs + 100);
    const incomplete = await app.request(
      `/api/leaderboard/v1/runs/${run.runId}/finish`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          "Idempotency-Key": "adventure-partial-0003",
        },
        body: JSON.stringify({ events: partialEvents }),
      }
    );
    assert.equal(incomplete.status, 409);
    assert.equal(
      ((await incomplete.json()) as { error: { code: string } }).error.code,
      "adventure_not_finished"
    );
  });

  it("expires unused runs and uses the Shanghai ISO week", async () => {
    const { app, advance } = setup();
    const { cookie, run } = await createRun(app);
    advance(5 * 60_000 + 1);
    const finish = await app.request(
      `/api/leaderboard/v1/runs/${run.runId}/finish`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          "Idempotency-Key": "expired-key-0001",
        },
        body: JSON.stringify({ events: [] }),
      }
    );
    assert.equal(finish.status, 410);
    assert.equal(
      ((await finish.json()) as { error: { code: string } }).error.code,
      "run_expired"
    );
    assert.equal(shanghaiWeekKey(Date.UTC(2026, 6, 15, 16)), "2026-W29");
  });
});

describe("spelling reports", () => {
  it("accepts reviewed Jyutping suggestions for Hong Kong stations", async () => {
    const { app } = setup();
    const line = getLineData("hongkong", "isl");
    assert.ok(line);
    const station = line.stations[0];
    assert.ok(station.fullJyutping);

    const response = await app.request("/api/leaderboard/v1/spelling-reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        city: "hongkong",
        stationName: station.name,
        lineId: "isl",
        field: "jyutping",
        currentValue: station.fullJyutping,
        suggestedValue: "gin1 nei4 dei6 seng4",
        context: { page: "play", inputMethod: "jyutping" },
      }),
    });
    assert.equal(response.status, 201);
  });

  it("accepts a valid report with required suggested value", async () => {
    const { app } = setup();
    const line = getLineData("shenzhen", "1");
    assert.ok(line);
    const station = line.stations[0];
    assert.ok(station);

    const response = await app.request("/api/leaderboard/v1/spelling-reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        city: "shenzhen",
        stationName: station.name,
        lineId: "1",
        field: "fullPinyin",
        currentValue: station.fullPinyin,
        suggestedValue: "foo bar baz",
        note: "test",
        context: { page: "play", inputMethod: "quanpin" },
      }),
    });
    assert.equal(response.status, 201);
    const body = (await response.json()) as { id: string; status: string };
    assert.equal(body.status, "open");
    assert.ok(body.id);
  });

  it("rejects missing suggested value and unknown stations", async () => {
    const { app } = setup();
    const missing = await app.request("/api/leaderboard/v1/spelling-reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        city: "shenzhen",
        stationName: "罗湖",
        field: "fullPinyin",
        currentValue: "luo hu",
        suggestedValue: "",
      }),
    });
    assert.equal(missing.status, 422);

    const unknown = await app.request("/api/leaderboard/v1/spelling-reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        city: "shenzhen",
        stationName: "不存在的站",
        field: "fullPinyin",
        currentValue: "xxx",
        suggestedValue: "foo bar",
      }),
    });
    assert.equal(unknown.status, 422);
  });

  it("dedupes identical suggestions within an hour", async () => {
    const { app } = setup();
    const payload = {
      city: "shenzhen",
      stationName: "罗湖",
      field: "pinyin",
      currentValue: "luohu",
      suggestedValue: "luohu2",
    };
    const first = await app.request("/api/leaderboard/v1/spelling-reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    assert.equal(first.status, 201);
    const firstBody = (await first.json()) as { id: string };

    const second = await app.request("/api/leaderboard/v1/spelling-reports", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    assert.equal(second.status, 200);
    const secondBody = (await second.json()) as { id: string };
    assert.equal(secondBody.id, firstBody.id);
  });
});

describe("overall leaderboard", () => {
  it("rejects an overall board with an invalid method", async () => {
    const { app } = setup();
    const response = await app.request(
      "/api/leaderboard/v1/entries?city=all&mode=adventure&method=emoji&period=all"
    );
    assert.equal(response.status, 422);
  });

  it("ranks adventure overall by the best city per player", async () => {
    const { app, db } = setup();
    insertPlayer(db, "p-fast", "FAST01", "港岛快车");
    insertPlayer(db, "p-slow", "SLOW01", "深圳慢车");
    insertVisibleEntry(db, {
      playerId: "p-fast",
      mode: "adventure",
      city: "hongkong",
      lineId: "all",
      rulesetVersion: "2",
      score: 180,
      targetUnits: 240,
    });
    insertVisibleEntry(db, {
      playerId: "p-fast",
      mode: "adventure",
      city: "shenzhen",
      lineId: "all",
      rulesetVersion: "2",
      score: 120,
      targetUnits: 210,
    });
    insertVisibleEntry(db, {
      playerId: "p-slow",
      mode: "adventure",
      city: "beijing",
      lineId: "all",
      rulesetVersion: "2",
      score: 150,
      targetUnits: 220,
    });

    const response = await app.request(
      "/api/leaderboard/v1/entries?city=all&mode=adventure&method=quanpin&period=all"
    );
    assert.equal(response.status, 200);
    const board = (await response.json()) as LeaderboardResponse;
    assert.equal(board.board.city, "all");
    assert.equal(board.board.cityName, "全部城市");
    assert.equal(board.board.lineName, "跨城总榜");
    assert.equal(board.board.mode, "adventure");
    assert.equal(board.board.rulesetVersion, "2");
    assert.equal(board.totalPlayers, 2);
    assert.equal(board.items.length, 2);
    assert.equal(board.items[0].playerTag, "FAST01");
    assert.equal(board.items[0].score, 180);
    assert.equal(board.items[0].city, "hongkong");
    assert.equal(board.items[0].cityName, getCityData("hongkong")?.city);
    assert.equal(board.items[1].playerTag, "SLOW01");
    assert.equal(board.items[1].city, "beijing");
  });

  it("keeps one loop overall row per player across lines and cities", async () => {
    const { app, db } = setup();
    insertPlayer(db, "p-loop", "LOOP01", "环线王");
    insertVisibleEntry(db, {
      playerId: "p-loop",
      mode: "loop",
      city: "shenzhen",
      lineId: "1",
      rulesetVersion: "1",
      score: 200,
      stations: 18,
    });
    insertVisibleEntry(db, {
      playerId: "p-loop",
      mode: "loop",
      city: "shenzhen",
      lineId: "2",
      rulesetVersion: "1",
      score: 160,
      stations: 14,
    });
    insertVisibleEntry(db, {
      playerId: "p-loop",
      mode: "loop",
      city: "beijing",
      lineId: "1",
      rulesetVersion: "1",
      score: 190,
      stations: 16,
    });

    const response = await app.request(
      "/api/leaderboard/v1/entries?city=all&mode=loop&method=quanpin&period=all"
    );
    assert.equal(response.status, 200);
    const board = (await response.json()) as LeaderboardResponse;
    assert.equal(board.board.lineName, "跨城限时");
    assert.equal(board.totalPlayers, 1);
    assert.equal(board.items[0].score, 200);
    assert.equal(board.items[0].city, "shenzhen");
    assert.equal(board.items[0].lineId, "1");
    assert.equal(
      board.items[0].lineName,
      getLineData("shenzhen", "1")?.name
    );
  });

  it("does not mix modes, methods, arenas, or old adventure rulesets on the overall board", async () => {
    const { app, db } = setup();
    insertPlayer(db, "p-mix", "MIX001", "混合选手");
    insertVisibleEntry(db, {
      playerId: "p-mix",
      mode: "adventure",
      city: "shanghai",
      lineId: "all",
      rulesetVersion: "2",
      score: 100,
    });
    insertVisibleEntry(db, {
      playerId: "p-mix",
      mode: "loop",
      city: "shanghai",
      lineId: "1",
      rulesetVersion: "1",
      score: 400,
    });
    insertVisibleEntry(db, {
      playerId: "p-mix",
      mode: "adventure",
      city: "shanghai",
      lineId: "all",
      method: "shuangpin",
      rulesetVersion: "2",
      score: 300,
    });
    insertVisibleEntry(db, {
      playerId: "p-mix",
      arena: "ai",
      mode: "adventure",
      city: "shanghai",
      lineId: "all",
      rulesetVersion: "2",
      score: 500,
    });
    insertVisibleEntry(db, {
      playerId: "p-mix",
      mode: "adventure",
      city: "shanghai",
      lineId: "all",
      rulesetVersion: "1",
      score: 600,
    });
    insertVisibleEntry(db, {
      playerId: "p-mix",
      mode: "adventure",
      city: "guangzhou",
      lineId: "all",
      rulesetVersion: "2",
      score: 90,
      status: "quarantined",
    });

    const response = await app.request(
      "/api/leaderboard/v1/entries?city=all&mode=adventure&method=quanpin&period=all"
    );
    assert.equal(response.status, 200);
    const board = (await response.json()) as LeaderboardResponse;
    assert.equal(board.totalPlayers, 1);
    assert.equal(board.items[0].score, 100);
    assert.equal(board.items[0].city, "shanghai");
  });

  it("keeps weekly overall boards on the current Shanghai week", async () => {
    const { app, db } = setup();
    insertPlayer(db, "p-week", "WEEK01", "本周乘客");
    insertVisibleEntry(db, {
      playerId: "p-week",
      mode: "adventure",
      city: "chengdu",
      lineId: "all",
      rulesetVersion: "2",
      period: "week",
      score: 110,
    });
    insertVisibleEntry(db, {
      playerId: "p-week",
      mode: "adventure",
      city: "chengdu",
      lineId: "all",
      rulesetVersion: "2",
      period: "all",
      score: 110,
    });
    insertVisibleEntry(db, {
      playerId: "p-week",
      mode: "adventure",
      city: "xian",
      lineId: "all",
      rulesetVersion: "2",
      period: "week",
      periodKey: "2020-W01",
      score: 999,
    });

    const response = await app.request(
      "/api/leaderboard/v1/entries?city=all&mode=adventure&method=quanpin&period=week"
    );
    assert.equal(response.status, 200);
    const board = (await response.json()) as LeaderboardResponse;
    assert.equal(board.totalPlayers, 1);
    assert.equal(board.items[0].score, 110);
    assert.equal(board.items[0].city, "chengdu");
  });

  it("leaves city-specific boards unchanged when an overall board exists", async () => {
    const { app, db } = setup();
    insertPlayer(db, "p-sz", "SZ0001", "深圳乘客");
    insertPlayer(db, "p-bj", "BJ0001", "北京乘客");
    insertVisibleEntry(db, {
      playerId: "p-sz",
      mode: "adventure",
      city: "shenzhen",
      lineId: "all",
      rulesetVersion: "2",
      score: 80,
    });
    insertVisibleEntry(db, {
      playerId: "p-bj",
      mode: "adventure",
      city: "beijing",
      lineId: "all",
      rulesetVersion: "2",
      score: 200,
    });

    const cityBoard = (await (
      await app.request(
        "/api/leaderboard/v1/entries?mode=adventure&city=shenzhen&method=quanpin&period=all"
      )
    ).json()) as LeaderboardResponse;
    assert.equal(cityBoard.totalPlayers, 1);
    assert.equal(cityBoard.items[0].playerTag, "SZ0001");
    assert.equal(cityBoard.items[0].city, undefined);
  });

  it("includes a replayed finish on the overall board with its city origin", async () => {
    const { app, advance } = setup();
    const { cookie, run } = await createRun(app);
    advance(60_100);
    const finish = await app.request(
      `/api/leaderboard/v1/runs/${run.runId}/finish`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: cookie,
          "Idempotency-Key": "overall-finish-0001",
        },
        body: JSON.stringify({ events: firstStationEvents() }),
      }
    );
    assert.equal(finish.status, 200);

    const overall = await app.request(
      "/api/leaderboard/v1/entries?city=all&mode=loop&method=quanpin&period=week"
    );
    assert.equal(overall.status, 200);
    const board = (await overall.json()) as LeaderboardResponse;
    assert.equal(board.totalPlayers, 1);
    assert.equal(board.items[0].city, "shenzhen");
    assert.equal(board.items[0].lineId, "1");
    assert.equal(board.items[0].playerTag, run.player.tag);
  });

  it("reflects claim-human on the overall human and AI boards", async () => {
    const { app, db } = setup();
    const { cookie, run } = await createRun(app);
    const player = db
      .prepare("SELECT id FROM players WHERE public_tag = ?")
      .get(run.player.tag) as { id: string };
    insertVisibleEntry(db, {
      playerId: player.id,
      arena: "ai",
      mode: "loop",
      city: "shenzhen",
      lineId: "1",
      rulesetVersion: "1",
      score: 220,
      wpm: 420,
    });

    const claimed = await app.request("/api/leaderboard/v1/me/claim-human", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: cookie,
      },
      body: JSON.stringify({
        mode: "loop",
        city: "shenzhen",
        lineId: "1",
        method: "quanpin",
        period: "all",
      }),
    });
    assert.equal(claimed.status, 200);

    const human = (await (
      await app.request(
        "/api/leaderboard/v1/entries?city=all&mode=loop&method=quanpin&period=all"
      )
    ).json()) as LeaderboardResponse;
    const ai = (await (
      await app.request(
        "/api/leaderboard/v1/entries?arena=ai&city=all&mode=loop&method=quanpin&period=all"
      )
    ).json()) as LeaderboardResponse;
    assert.equal(human.totalPlayers, 1);
    assert.equal(human.items[0].playerTag, run.player.tag);
    assert.equal(ai.totalPlayers, 0);
  });
});
