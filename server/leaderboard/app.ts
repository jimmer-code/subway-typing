import { createHash, createHmac, randomBytes, randomUUID } from "node:crypto";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { getCookie, setCookie } from "hono/cookie";
import { cors } from "hono/cors";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import {
  ADVENTURE_MIN_TARGET_UNITS,
  adventureRouteIsRanked,
  calculateAdventureScore,
  countAdventureTargetUnits,
} from "../../src/lib/adventure-ranking";
import { getCityData, getLineData } from "../../src/lib/metro-data";
import {
  LEADERBOARD_RULESET_VERSION,
  LEADERBOARD_RULESET_VERSIONS,
  type Arena,
  type LeaderboardApiErrorBody,
  type LeaderboardPeriod,
  type PublicPlayer,
  type RankedFinishResult,
  type RankedInputEvent,
  type RankedMode,
  type SpellingReportField,
} from "../../src/lib/leaderboard-types";
import type { InputMethod, ShuangpinScheme } from "../../src/lib/types";
import {
  INPUT_METHODS as SUPPORTED_INPUT_METHODS,
  inputMethodIsAvailable,
} from "../../src/lib/input-method";
import { parseBoardKey, type LeaderboardDb } from "./db";
import {
  ReplayValidationError,
  replayRankedRun,
  resolveRankedStations,
} from "./scoring";
import { shanghaiWeekKey } from "./week";

export { shanghaiWeekKey } from "./week";

const API_BASE = "/api/leaderboard/v1";
const GUEST_COOKIE = "st_guest";
const LOOP_RUN_TTL_MS = 5 * 60_000;
const ADVENTURE_RUN_TTL_MS = 45 * 60_000;
const INPUT_METHODS = new Set<InputMethod>(SUPPORTED_INPUT_METHODS);
const SHUANGPIN_SCHEMES = new Set<ShuangpinScheme>([
  "xiaohe",
  "ziranma",
  "sogou",
  "microsoft",
  "pinyinjiajia",
  "abc",
]);
const CONTROL_OR_FORMAT_RE = /[\p{Cc}\p{Cf}]/u;
const SPELLING_FIELDS = new Set<SpellingReportField>([
  "jyutping",
  "fullPinyin",
  "pinyin",
  "name",
  "other",
]);
const SPELLING_NOTE_MAX = 200;
const SPELLING_VALUE_MAX = 80;
const SPELLING_RATE_HOUR = 5;
const SPELLING_RATE_DAY = 20;

interface AppVariables {
  requestId: string;
}

type AppContext = Context<{ Variables: AppVariables }>;

interface PlayerRow {
  id: string;
  token_hash: string;
  public_tag: string;
  nickname: string;
  created_at: number;
  last_seen_at: number;
}

interface RunRow {
  id: string;
  player_id: string;
  board_key: string;
  mode: RankedMode;
  arena: Arena;
  city: string;
  line_id: string;
  route_json: string | null;
  input_method: InputMethod;
  scheme: ShuangpinScheme;
  ruleset_version: string;
  issued_at: number;
  expires_at: number;
  consumed_at: number | null;
  idempotency_key: string | null;
  bot_name: string | null;
  pow_challenge: string | null;
  status: string;
  result_json: string | null;
}

interface EntryRow {
  board_key: string;
  period: LeaderboardPeriod;
  period_key: string;
  player_id: string;
  scheme: ShuangpinScheme;
  bot_name: string | null;
  score: number;
  base_score: number;
  wpm: number;
  accuracy_x10: number;
  stations_completed: number;
  target_units: number;
  elapsed_ms: number;
  achieved_at: number;
  status: string;
  arena?: string | null;
  mode?: string | null;
  city?: string | null;
  line_id?: string | null;
  input_method?: string | null;
  ruleset_version?: string | null;
}

interface ListedEntryRow extends EntryRow {
  public_tag: string;
  nickname: string;
}

interface CursorPayload {
  score: number;
  wpm: number;
  accuracyX10: number;
  stationsCompleted: number;
  targetUnits: number;
  achievedAt: number;
  playerId: string;
  rank: number;
}

export interface CreateLeaderboardAppOptions {
  db: LeaderboardDb;
  now?: () => number;
  ipHashSecret?: string;
  disableRateLimits?: boolean;
  allowedOrigins?: string[];
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function publicPlayer(row: PlayerRow): PublicPlayer {
  return { nickname: row.nickname, tag: row.public_tag };
}

function boardKey(
  arena: Arena,
  mode: RankedMode,
  city: string,
  lineId: string,
  method: InputMethod,
  rulesetVersion = LEADERBOARD_RULESET_VERSIONS[mode]
): string {
  return [
    `r${rulesetVersion}`,
    arena,
    mode,
    city,
    mode === "loop" ? lineId : "all",
    method,
  ].join("|");
}

function periodKey(period: LeaderboardPeriod, now: number): string {
  return period === "week" ? shanghaiWeekKey(now) : "all";
}

function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload)).toString("base64url");
}

function decodeCursor(raw: string | undefined): CursorPayload | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(
      Buffer.from(raw, "base64url").toString("utf8")
    ) as Partial<CursorPayload>;
    if (
      !Number.isInteger(parsed.score) ||
      !Number.isInteger(parsed.wpm) ||
      !Number.isInteger(parsed.accuracyX10) ||
      !Number.isInteger(parsed.stationsCompleted) ||
      !Number.isInteger(parsed.targetUnits) ||
      !Number.isInteger(parsed.achievedAt) ||
      !Number.isInteger(parsed.rank) ||
      typeof parsed.playerId !== "string"
    ) {
      return null;
    }
    return parsed as CursorPayload;
  } catch {
    return null;
  }
}

function isBetter(
  mode: RankedMode,
  rulesetVersion: string,
  candidate: EntryRow,
  existing: EntryRow | undefined
): boolean {
  if (!existing) return true;
  if (mode === "adventure" && rulesetVersion === "1") {
    if (candidate.stations_completed !== existing.stations_completed) {
      return candidate.stations_completed > existing.stations_completed;
    }
    if (candidate.wpm !== existing.wpm) return candidate.wpm > existing.wpm;
    if (candidate.accuracy_x10 !== existing.accuracy_x10) {
      return candidate.accuracy_x10 > existing.accuracy_x10;
    }
    return candidate.achieved_at < existing.achieved_at;
  }
  if (mode === "adventure") {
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
  if (candidate.score !== existing.score) return candidate.score > existing.score;
  if (candidate.accuracy_x10 !== existing.accuracy_x10) {
    return candidate.accuracy_x10 > existing.accuracy_x10;
  }
  if (candidate.stations_completed !== existing.stations_completed) {
    return candidate.stations_completed > existing.stations_completed;
  }
  return candidate.achieved_at < existing.achieved_at;
}

function rankingOrderSql(
  mode: RankedMode,
  rulesetVersion: string,
  alias = "e"
): string {
  const column = (name: string) => `${alias}.${name}`;
  if (mode === "adventure" && rulesetVersion === "1") {
    return `${column("stations_completed")} DESC, ${column("wpm")} DESC, ${column("accuracy_x10")} DESC, ${column("achieved_at")} ASC, ${column("player_id")} ASC`;
  }
  if (mode === "adventure") {
    return `${column("score")} DESC, ${column("accuracy_x10")} DESC, ${column("wpm")} DESC, ${column("target_units")} DESC, ${column("achieved_at")} ASC, ${column("player_id")} ASC`;
  }
  return `${column("score")} DESC, ${column("accuracy_x10")} DESC, ${column("stations_completed")} DESC, ${column("achieved_at")} ASC, ${column("player_id")} ASC`;
}

function afterCursorPredicateSql(mode: RankedMode): string {
  return mode === "adventure"
    ? `e.score < @cursorScore OR
             (e.score = @cursorScore AND e.accuracy_x10 < @cursorAccuracyX10) OR
             (e.score = @cursorScore AND e.accuracy_x10 = @cursorAccuracyX10 AND e.wpm < @cursorWpm) OR
             (e.score = @cursorScore AND e.accuracy_x10 = @cursorAccuracyX10 AND e.wpm = @cursorWpm AND e.target_units < @cursorTargetUnits) OR
             (e.score = @cursorScore AND e.accuracy_x10 = @cursorAccuracyX10 AND e.wpm = @cursorWpm AND e.target_units = @cursorTargetUnits AND e.achieved_at > @cursorAchievedAt) OR
             (e.score = @cursorScore AND e.accuracy_x10 = @cursorAccuracyX10 AND e.wpm = @cursorWpm AND e.target_units = @cursorTargetUnits AND e.achieved_at = @cursorAchievedAt AND e.player_id > @cursorPlayerId)`
    : `e.score < @cursorScore OR
             (e.score = @cursorScore AND e.accuracy_x10 < @cursorAccuracyX10) OR
             (e.score = @cursorScore AND e.accuracy_x10 = @cursorAccuracyX10 AND e.stations_completed < @cursorStations) OR
             (e.score = @cursorScore AND e.accuracy_x10 = @cursorAccuracyX10 AND e.stations_completed = @cursorStations AND e.achieved_at > @cursorAchievedAt) OR
             (e.score = @cursorScore AND e.accuracy_x10 = @cursorAccuracyX10 AND e.stations_completed = @cursorStations AND e.achieved_at = @cursorAchievedAt AND e.player_id > @cursorPlayerId)`;
}

function boardScopeBind(boardKey: string) {
  const parsed = parseBoardKey(boardKey);
  return {
    arena: parsed?.arena ?? null,
    mode: parsed?.mode ?? null,
    city: parsed?.city ?? null,
    line_id: parsed?.lineId ?? null,
    input_method: parsed?.method ?? null,
    ruleset_version: parsed?.rulesetVersion ?? null,
  };
}

function parseOverallBoard(
  requestedArena: string,
  requestedMode: string,
  method: string
) {
  if (requestedArena !== "human" && requestedArena !== "ai") return null;
  if (requestedMode !== "loop" && requestedMode !== "adventure") return null;
  if (!INPUT_METHODS.has(method as InputMethod)) return null;
  const mode = requestedMode as RankedMode;
  return {
    arena: requestedArena as Arena,
    mode,
    method: method as InputMethod,
    rulesetVersion: LEADERBOARD_RULESET_VERSIONS[mode],
  };
}

function serializeLeaderboardItem(
  row: ListedEntryRow,
  rank: number,
  includeOrigin: boolean
) {
  const item = {
    rank,
    nickname: row.nickname,
    playerTag: row.public_tag,
    scheme: row.scheme,
    botName: row.bot_name,
    score: row.score,
    baseScore: row.base_score,
    wpm: row.wpm,
    accuracy: row.accuracy_x10 / 10,
    stationsCompleted: row.stations_completed,
    targetUnits: row.target_units,
    elapsedMs: row.elapsed_ms,
    achievedAt: row.achieved_at,
  };
  if (!includeOrigin) return item;
  const cityId = row.city ?? "";
  const originLineId = row.line_id ?? "";
  const cityData = getCityData(cityId);
  const line = row.mode === "loop" ? getLineData(cityId, originLineId) : null;
  return {
    ...item,
    city: cityId,
    cityName: cityData?.city ?? cityId,
    lineId: originLineId,
    lineName: line?.name ?? (row.mode === "adventure" ? "全城冒险" : originLineId),
  };
}

function normalizeNickname(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const nickname = value.trim().normalize("NFKC");
  if (CONTROL_OR_FORMAT_RE.test(nickname)) return null;
  const length = [...new Intl.Segmenter("zh-CN", { granularity: "grapheme" }).segment(nickname)].length;
  if (length < 2 || length > 12) return null;
  return nickname;
}

function normalizeSpellingText(value: unknown, maxLen: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.trim().normalize("NFKC");
  if (!text || CONTROL_OR_FORMAT_RE.test(text)) return null;
  if ([...text].length > maxLen) return null;
  return text;
}

function normalizeSuggestedValue(
  field: SpellingReportField,
  value: unknown
): string | null {
  const text = normalizeSpellingText(value, SPELLING_VALUE_MAX);
  if (!text) return null;
  if (field === "fullPinyin") {
    // 空格分音节全拼：字母、空格、数字（虹桥2号航站楼）
    if (!/^[a-z0-9]+(?:\s+[a-z0-9]+)*$/i.test(text)) return null;
    return text.toLowerCase();
  }
  if (field === "jyutping") {
    // LSHK 粤拼：空格分音节，每节以 1–6 声调数字结束。
    if (!/^[a-z]+[1-6](?:\s+[a-z]+[1-6])*$/i.test(text)) return null;
    return text.toLowerCase();
  }
  if (field === "pinyin") {
    if (!/^[a-z0-9]+$/i.test(text)) return null;
    return text.toLowerCase();
  }
  if (field === "name") {
    // 站名：汉字、数字、少量连接符
    if (!/^[\u4e00-\u9fff0-9A-Za-z·•\-—]+$/.test(text)) return null;
    return text;
  }
  return text;
}

export function createLeaderboardApp(options: CreateLeaderboardAppOptions) {
  const { db } = options;
  const now = options.now ?? Date.now;
  const ipHashSecret = options.ipHashSecret ?? "subway-typing-local-dev";
  const allowedOrigins = new Set(
    options.allowedOrigins ?? [
      "http://localhost:3000",
      "http://localhost:3001",
      "http://127.0.0.1:3000",
      "http://127.0.0.1:3001",
      "https://typing.lemonation.cloud",
    ]
  );
  const rateBuckets = new Map<string, { startedAt: number; count: number }>();
  const app = new Hono<{ Variables: AppVariables }>();

  app.use("*", async (c, next) => {
    c.set("requestId", randomUUID());
    await next();
    c.header("X-Request-Id", c.get("requestId"));
    c.header("X-Content-Type-Options", "nosniff");
  });

  app.use(
    `${API_BASE}/*`,
    cors({
      origin: (origin) => (allowedOrigins.has(origin) ? origin : ""),
      allowMethods: ["GET", "POST", "PATCH", "OPTIONS"],
      allowHeaders: ["Content-Type", "Idempotency-Key"],
      credentials: true,
      maxAge: 600,
    })
  );

  app.use(
    `${API_BASE}/*`,
    bodyLimit({
      maxSize: 128 * 1024,
      onError: (c) =>
        apiError(c, 413, "request_too_large", "请求内容超过大小限制"),
    })
  );

  function apiError(
    c: AppContext,
    status: ContentfulStatusCode,
    code: string,
    message: string,
    details?: unknown
  ) {
    const body: LeaderboardApiErrorBody = {
      error: {
        code,
        message,
        ...(details === undefined ? {} : { details }),
        requestId: c.get("requestId"),
      },
    };
    return c.json(body, status);
  }

  function checkRateLimit(
    key: string,
    limit: number,
    windowMs: number
  ): number | null {
    if (options.disableRateLimits) return null;
    const current = now();
    const bucket = rateBuckets.get(key);
    if (!bucket || current - bucket.startedAt >= windowMs) {
      rateBuckets.set(key, { startedAt: current, count: 1 });
      return null;
    }
    bucket.count += 1;
    if (bucket.count <= limit) return null;
    return Math.max(1, Math.ceil((windowMs - (current - bucket.startedAt)) / 1_000));
  }

  function hashedIp(c: AppContext): string {
    const raw =
      c.req.header("x-forwarded-for")?.split(",")[0]?.trim() ||
      c.req.header("x-real-ip") ||
      "local";
    return createHmac("sha256", ipHashSecret)
      .update(`${new Date(now()).toISOString().slice(0, 10)}:${raw}`)
      .digest("hex")
      .slice(0, 24);
  }

  function findPlayer(c: AppContext): PlayerRow | null {
    const token = getCookie(c, GUEST_COOKIE);
    if (!token) return null;
    const row = db
      .prepare("SELECT * FROM players WHERE token_hash = ?")
      .get(sha256(token)) as PlayerRow | undefined;
    if (!row) return null;
    db.prepare("UPDATE players SET last_seen_at = ? WHERE id = ?").run(now(), row.id);
    return row;
  }

  function getOrCreatePlayer(c: AppContext): PlayerRow {
    const existing = findPlayer(c);
    if (existing) return existing;

    const token = randomBytes(32).toString("base64url");
    const id = randomUUID();
    const tag = randomBytes(4).toString("hex").slice(0, 6).toUpperCase();
    const timestamp = now();
    const row: PlayerRow = {
      id,
      token_hash: sha256(token),
      public_tag: tag,
      nickname: `乘客·${tag}`,
      created_at: timestamp,
      last_seen_at: timestamp,
    };
    db.prepare(
      `INSERT INTO players
        (id, token_hash, public_tag, nickname, created_at, last_seen_at)
       VALUES
        (@id, @token_hash, @public_tag, @nickname, @created_at, @last_seen_at)`
    ).run(row);

    const forwardedProto = c.req.header("x-forwarded-proto");
    const secure =
      forwardedProto === "https" ||
      new URL(c.req.url).protocol === "https:" ||
      process.env.NODE_ENV === "production";
    setCookie(c, GUEST_COOKIE, token, {
      httpOnly: true,
      secure,
      sameSite: "Lax",
      path: "/",
      maxAge: 365 * 24 * 60 * 60,
    });
    return row;
  }

  function parseBoard(
    requestedArena: string,
    requestedMode: string,
    city: string,
    lineId: string,
    method: string
  ) {
    if (requestedArena !== "human" && requestedArena !== "ai") return null;
    const arena = requestedArena as Arena;
    if (requestedMode !== "loop" && requestedMode !== "adventure") return null;
    const mode = requestedMode as RankedMode;
    const cityData = getCityData(city);
    if (
      !cityData ||
      !INPUT_METHODS.has(method as InputMethod) ||
      !inputMethodIsAvailable(city, method as InputMethod)
    ) {
      return null;
    }
    const line = mode === "loop" ? getLineData(city, lineId) : null;
    if (mode === "loop" && !line) return null;
    const rulesetVersion = LEADERBOARD_RULESET_VERSIONS[mode];
    return {
      arena,
      mode,
      rulesetVersion,
      cityData,
      line,
      lineId: mode === "loop" ? lineId : "all",
      method: method as InputMethod,
      key: boardKey(arena, mode, city, lineId, method as InputMethod, rulesetVersion),
    };
  }

  function getRank(
    mode: RankedMode,
    rulesetVersion: string,
    entry: EntryRow,
    period: LeaderboardPeriod,
    key: string
  ): number {
    const betterEntryPredicate =
      mode === "adventure" && rulesetVersion === "1"
        ? `stations_completed > @stationsCompleted OR
             (stations_completed = @stationsCompleted AND wpm > @wpm) OR
             (stations_completed = @stationsCompleted AND wpm = @wpm AND accuracy_x10 > @accuracyX10) OR
             (stations_completed = @stationsCompleted AND wpm = @wpm AND accuracy_x10 = @accuracyX10 AND achieved_at < @achievedAt) OR
             (stations_completed = @stationsCompleted AND wpm = @wpm AND accuracy_x10 = @accuracyX10 AND achieved_at = @achievedAt AND player_id < @playerId)`
        : mode === "adventure"
          ? `score > @score OR
             (score = @score AND accuracy_x10 > @accuracyX10) OR
             (score = @score AND accuracy_x10 = @accuracyX10 AND wpm > @wpm) OR
             (score = @score AND accuracy_x10 = @accuracyX10 AND wpm = @wpm AND target_units > @targetUnits) OR
             (score = @score AND accuracy_x10 = @accuracyX10 AND wpm = @wpm AND target_units = @targetUnits AND achieved_at < @achievedAt) OR
             (score = @score AND accuracy_x10 = @accuracyX10 AND wpm = @wpm AND target_units = @targetUnits AND achieved_at = @achievedAt AND player_id < @playerId)`
          : `score > @score OR
             (score = @score AND accuracy_x10 > @accuracyX10) OR
             (score = @score AND accuracy_x10 = @accuracyX10 AND stations_completed > @stationsCompleted) OR
             (score = @score AND accuracy_x10 = @accuracyX10 AND stations_completed = @stationsCompleted AND achieved_at < @achievedAt) OR
             (score = @score AND accuracy_x10 = @accuracyX10 AND stations_completed = @stationsCompleted AND achieved_at = @achievedAt AND player_id < @playerId)`;
    const result = db
      .prepare(
        `SELECT COUNT(*) + 1 AS rank
         FROM leaderboard_entries
         WHERE board_key = @boardKey
           AND period = @period
           AND period_key = @periodKey
           AND status = 'visible'
           AND (
             ${betterEntryPredicate}
           )`
      )
      .get({
        boardKey: entry.board_key,
        period,
        periodKey: key,
        score: entry.score,
        wpm: entry.wpm,
        accuracyX10: entry.accuracy_x10,
        stationsCompleted: entry.stations_completed,
        targetUnits: entry.target_units,
        achievedAt: entry.achieved_at,
        playerId: entry.player_id,
      }) as { rank: number };
    return result.rank;
  }

  function upsertPersonalBest(
    mode: RankedMode,
    rulesetVersion: string,
    entry: EntryRow
  ): boolean {
    const existing = db
      .prepare(
        `SELECT * FROM leaderboard_entries
         WHERE board_key = ? AND period = ? AND period_key = ? AND player_id = ?`
      )
      .get(
        entry.board_key,
        entry.period,
        entry.period_key,
        entry.player_id
      ) as EntryRow | undefined;
    if (!isBetter(mode, rulesetVersion, entry, existing)) return false;

    db.prepare(
      `INSERT INTO leaderboard_entries (
        board_key, period, period_key, player_id, scheme, bot_name, score, base_score, wpm,
        accuracy_x10, stations_completed, target_units, elapsed_ms, achieved_at, status,
        arena, mode, city, line_id, input_method, ruleset_version
      ) VALUES (
        @board_key, @period, @period_key, @player_id, @scheme, @bot_name, @score, @base_score, @wpm,
        @accuracy_x10, @stations_completed, @target_units, @elapsed_ms, @achieved_at, @status,
        @arena, @mode, @city, @line_id, @input_method, @ruleset_version
      )
      ON CONFLICT(board_key, period, period_key, player_id) DO UPDATE SET
        scheme = excluded.scheme,
        bot_name = excluded.bot_name,
        score = excluded.score,
        base_score = excluded.base_score,
        wpm = excluded.wpm,
        accuracy_x10 = excluded.accuracy_x10,
        stations_completed = excluded.stations_completed,
        target_units = excluded.target_units,
        elapsed_ms = excluded.elapsed_ms,
        achieved_at = excluded.achieved_at,
        status = excluded.status,
        arena = excluded.arena,
        mode = excluded.mode,
        city = excluded.city,
        line_id = excluded.line_id,
        input_method = excluded.input_method,
        ruleset_version = excluded.ruleset_version`
    ).run({ ...entry, ...boardScopeBind(entry.board_key) });
    return true;
  }

  app.get(`${API_BASE}/health`, (c) => {
    c.header("Cache-Control", "no-store");
    return c.json({
      status: "ok",
      rulesetVersion: LEADERBOARD_RULESET_VERSION,
      rulesetVersions: LEADERBOARD_RULESET_VERSIONS,
    });
  });

  app.post(`${API_BASE}/runs`, async (c) => {
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return apiError(c, 400, "invalid_json", "请求不是有效的 JSON");
    }
    const value = body as Record<string, unknown>;
    const city = typeof value.city === "string" ? value.city : "";
    const lineId = typeof value.lineId === "string" ? value.lineId : "";
    const method = typeof value.inputMethod === "string" ? value.inputMethod : "";
    const requestedArena =
      typeof value.arena === "string" ? value.arena : "human";
    const requestedMode =
      value.mode === undefined
        ? "loop"
        : typeof value.mode === "string"
          ? value.mode
          : "";
    const botNameRaw = typeof value.botName === "string" ? value.botName.trim() : "";
    const botName = botNameRaw.slice(0, 40) || null;
    const board = parseBoard(requestedArena, requestedMode, city, lineId, method);
    if (!board || !getLineData(city, lineId)) {
      return apiError(c, 422, "invalid_board", "排位榜单参数不合法");
    }

    const requestedScheme =
      typeof value.shuangpinScheme === "string"
        ? value.shuangpinScheme
        : "xiaohe";
    if (
      board.method === "shuangpin" &&
      !SHUANGPIN_SCHEMES.has(requestedScheme as ShuangpinScheme)
    ) {
      return apiError(c, 422, "invalid_scheme", "双拼方案不合法");
    }
    const scheme = (
      board.method === "shuangpin" ? requestedScheme : "xiaohe"
    ) as ShuangpinScheme;

    let routeJson: string | null = null;
    let routeTargetUnits = 0;
    if (board.mode === "adventure") {
      const stationNames =
        Array.isArray(value.stationNames) &&
        value.stationNames.every((stationName) => typeof stationName === "string")
          ? (value.stationNames as string[])
          : [];
      try {
        const routeStations = resolveRankedStations({
          mode: board.mode,
          city,
          lineId,
          stationNames,
        });
        routeTargetUnits = countAdventureTargetUnits(
          routeStations,
          board.method,
          scheme
        );
        if (!adventureRouteIsRanked(routeTargetUnits, board.method)) {
          return apiError(
            c,
            422,
            "adventure_route_too_short",
            "这段旅程较短，可练习但不能发到冒险榜",
            {
              targetUnits: routeTargetUnits,
              minimumTargetUnits: ADVENTURE_MIN_TARGET_UNITS[board.method],
            }
          );
        }
        routeJson = JSON.stringify(routeStations.map((station) => station.name));
      } catch (error) {
        if (error instanceof ReplayValidationError) {
          return apiError(c, 422, error.code, error.message, error.details);
        }
        throw error;
      }
    }

    const player = getOrCreatePlayer(c);
    const isAi = board.arena === "ai";
    const retryAfter = checkRateLimit(
      `start:${player.id}:${hashedIp(c)}`,
      isAi ? 60 : 20,
      60_000
    );
    if (retryAfter != null) {
      c.header("Retry-After", String(retryAfter));
      return apiError(c, 429, "rate_limited", "创建排位局过于频繁");
    }

    const timestamp = now();
    const runId = randomUUID();
    const runTtlMs =
      board.mode === "loop" ? LOOP_RUN_TTL_MS : ADVENTURE_RUN_TTL_MS;
    // The player can choose AI only on the result screen, so every run needs
    // a challenge ready even when it starts in the human arena.
    const powChallenge = randomBytes(16).toString("hex");

    db.prepare(
      `INSERT INTO ranked_runs (
        id, player_id, board_key, mode, arena, city, line_id, route_json, input_method, scheme,
        ruleset_version, issued_at, expires_at, bot_name, pow_challenge
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      runId,
      player.id,
      board.key,
      board.mode,
      board.arena,
      city,
      lineId,
      routeJson,
      board.method,
      scheme,
      board.rulesetVersion,
      timestamp,
      timestamp + runTtlMs,
      botName,
      powChallenge
    );

    c.header("Cache-Control", "no-store");
    return c.json(
      {
        runId,
        mode: board.mode,
        arena: board.arena,
        expiresAt: timestamp + runTtlMs,
        rulesetVersion: board.rulesetVersion,
        player: publicPlayer(player),
        powChallenge,
      },
      201
    );
  });

  app.post(`${API_BASE}/runs/:runId/finish`, async (c) => {
    const player = findPlayer(c);
    if (!player) {
      return apiError(c, 401, "guest_required", "匿名玩家凭据已失效");
    }
    const idempotencyKey = c.req.header("Idempotency-Key")?.trim() ?? "";
    if (idempotencyKey.length < 8 || idempotencyKey.length > 128) {
      return apiError(
        c,
        400,
        "invalid_idempotency_key",
        "需要有效的 Idempotency-Key"
      );
    }

    const run = db
      .prepare("SELECT * FROM ranked_runs WHERE id = ?")
      .get(c.req.param("runId")) as RunRow | undefined;
    if (!run) return apiError(c, 404, "run_not_found", "找不到本次排位局");
    if (run.player_id !== player.id) {
      return apiError(c, 403, "run_owner_mismatch", "这不是当前玩家的排位局");
    }
    if (run.consumed_at != null) {
      if (run.idempotency_key === idempotencyKey && run.result_json) {
        c.header("Cache-Control", "no-store");
        return c.json(JSON.parse(run.result_json) as RankedFinishResult);
      }
      return apiError(c, 409, "run_already_finished", "本次排位局已经提交");
    }
    if (now() > run.expires_at) {
      return apiError(c, 410, "run_expired", "本次排位记录已过期");
    }

    const retryAfter = checkRateLimit(
      `finish:${player.id}:${hashedIp(c)}`,
      run.arena === "ai" ? 300 : 90,
      60 * 60_000
    );
    if (retryAfter != null) {
      c.header("Retry-After", String(retryAfter));
      return apiError(c, 429, "rate_limited", "提交排位成绩过于频繁");
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return apiError(c, 400, "invalid_json", "请求不是有效的 JSON");
    }
    const events = (body as { events?: unknown }).events;
    if (!Array.isArray(events)) {
      return apiError(c, 422, "invalid_events", "缺少输入轨迹");
    }

    // Allow switching arena at finish time (player decides at result screen)
    const finishBody = body as { arena?: unknown; botName?: unknown; powSolution?: unknown };
    let effectiveArena: Arena = run.arena;
    if (typeof finishBody.arena === "string" && (finishBody.arena === "human" || finishBody.arena === "ai")) {
      effectiveArena = finishBody.arena;
    }
    const finishBotNameRaw = typeof finishBody.botName === "string" ? finishBody.botName.trim() : "";
    const finishBotName = finishBotNameRaw.slice(0, 40) || run.bot_name;
    // Recompute board_key if arena changed
    let effectiveBoardKey = effectiveArena !== run.arena
      ? boardKey(effectiveArena, run.mode, run.city, run.line_id, run.input_method, run.ruleset_version)
      : run.board_key;

    let replayed;
    try {
      const stationNames = run.route_json
        ? (JSON.parse(run.route_json) as string[])
        : undefined;
      replayed = replayRankedRun({
        mode: run.mode,
        arena: effectiveArena,
        city: run.city,
        lineId: run.line_id,
        stationNames,
        inputMethod: run.input_method,
        scheme: run.scheme,
        events: events as RankedInputEvent[],
      });
    } catch (error) {
      if (error instanceof ReplayValidationError) {
        return apiError(c, 422, error.code, error.message, error.details);
      }
      throw error;
    }

    const timestamp = now();
    if (run.mode === "adventure" && !replayed.completedLine) {
      return apiError(c, 409, "adventure_not_finished", "冒险旅程尚未完成");
    }
    // AI arena: verify proof-of-work (SHA-256 prefix with 4 leading zero bits)
    // Checked after replay/completion validation so incomplete runs get proper errors
    if (effectiveArena === "ai" && run.pow_challenge) {
      const powSolution = typeof finishBody.powSolution === "string" ? finishBody.powSolution : "";
      const powHash = createHash("sha256")
        .update(`${run.pow_challenge}:${powSolution}`)
        .digest("hex");
      if (!powSolution || !powHash.startsWith("0")) {
        return apiError(c, 422, "pow_failed", "AI 竞技场需要完成验证挑战");
      }
    }
    const usesAdventureJourneyScore =
      run.mode === "adventure" && run.ruleset_version !== "1";
    if (
      usesAdventureJourneyScore &&
      !adventureRouteIsRanked(replayed.targetUnits, run.input_method)
    ) {
      return apiError(
        c,
        422,
        "adventure_route_too_short",
        "这段旅程较短，可练习但不能发到冒险榜",
        {
          targetUnits: replayed.targetUnits,
          minimumTargetUnits: ADVENTURE_MIN_TARGET_UNITS[run.input_method],
        }
      );
    }
    if (
      run.mode === "loop" &&
      !replayed.completedLine &&
      timestamp - run.issued_at < 58_000
    ) {
      return apiError(c, 409, "run_not_finished", "60 秒排位尚未结束");
    }
    if (replayed.elapsedMs > timestamp - run.issued_at + 2_000) {
      return apiError(c, 422, "invalid_elapsed_time", "对局用时无法验证");
    }

    const baseScore = replayed.score;
    const rankedScore = usesAdventureJourneyScore
      ? calculateAdventureScore({
          baseScore,
          elapsedMs: replayed.elapsedMs,
          targetUnits: replayed.targetUnits,
          inputMethod: run.input_method,
        }).score
      : baseScore;
    const targetUnits = run.mode === "adventure" ? replayed.targetUnits : 0;
    // Human arena speed limit: if exceeded, redirect to AI arena instead of discarding.
    const redirectedToAi =
      replayed.suspiciousReason === "impossible_speed" &&
      effectiveArena === "human";
    if (redirectedToAi) {
      effectiveArena = "ai";
      effectiveBoardKey = boardKey(
        "ai",
        run.mode,
        run.city,
        run.line_id,
        run.input_method,
        run.ruleset_version
      );
    }
    const status = replayed.suspiciousReason ? "quarantined" : "ranked";
    const weekKey = shanghaiWeekKey(timestamp);
    let weekBest = false;
    let allTimeBest = false;
    let weekRank: number | null = null;
    let allTimeRank: number | null = null;

    const finishTransaction = db.transaction(() => {
      if (status === "ranked" || redirectedToAi) {
        const common = {
          board_key: effectiveBoardKey,
          player_id: player.id,
          scheme: run.scheme,
          bot_name: redirectedToAi ? (finishBotName || "auto-redirected") : finishBotName,
          score: rankedScore,
          base_score: baseScore,
          wpm: replayed.wpm,
          accuracy_x10: Math.round(replayed.accuracy * 10),
          stations_completed: replayed.stationsCompleted,
          target_units: targetUnits,
          elapsed_ms: replayed.elapsedMs,
          achieved_at: timestamp,
          status: "visible",
        };
        const weekEntry: EntryRow = {
          ...common,
          period: "week",
          period_key: weekKey,
        };
        const allEntry: EntryRow = {
          ...common,
          period: "all",
          period_key: "all",
        };
        weekBest = upsertPersonalBest(
          run.mode,
          run.ruleset_version,
          weekEntry
        );
        allTimeBest = upsertPersonalBest(
          run.mode,
          run.ruleset_version,
          allEntry
        );

        const currentWeek = db
          .prepare(
            `SELECT * FROM leaderboard_entries
             WHERE board_key = ? AND period = 'week' AND period_key = ? AND player_id = ?`
          )
          .get(effectiveBoardKey, weekKey, player.id) as EntryRow;
        const currentAll = db
          .prepare(
            `SELECT * FROM leaderboard_entries
             WHERE board_key = ? AND period = 'all' AND period_key = 'all' AND player_id = ?`
          )
          .get(effectiveBoardKey, player.id) as EntryRow;
        weekRank = getRank(
          run.mode,
          run.ruleset_version,
          currentWeek,
          "week",
          weekKey
        );
        allTimeRank = getRank(
          run.mode,
          run.ruleset_version,
          currentAll,
          "all",
          "all"
        );
      }

      const result: RankedFinishResult = {
        status: redirectedToAi ? "ranked" : status,
        arena: effectiveArena,
        score: rankedScore,
        baseScore,
        wpm: replayed.wpm,
        accuracy: replayed.accuracy,
        stationsCompleted: replayed.stationsCompleted,
        targetUnits,
        elapsedMs: replayed.elapsedMs,
        player: publicPlayer(player),
        botName: redirectedToAi ? (finishBotName || "auto-redirected") : finishBotName,
        personalBest: { week: weekBest, allTime: allTimeBest },
        ranks: { week: weekRank, allTime: allTimeRank },
      };
      db.prepare(
        `UPDATE ranked_runs
         SET consumed_at = ?, idempotency_key = ?, status = ?, result_json = ?,
             arena = ?, board_key = ?, bot_name = ?
         WHERE id = ?`
      ).run(timestamp, idempotencyKey, redirectedToAi ? "ranked" : status, JSON.stringify(result), effectiveArena, effectiveBoardKey, result.botName, run.id);
      return result;
    });

    const result = finishTransaction();
    c.header("Cache-Control", "no-store");
    return c.json(result);
  });

  app.get(`${API_BASE}/entries`, (c) => {
    const requestedArena = c.req.query("arena") ?? "human";
    const requestedMode = c.req.query("mode") ?? "loop";
    const city = c.req.query("city") ?? "";
    const lineId = c.req.query("lineId") ?? "";
    const method = c.req.query("method") ?? "";
    const isOverall = city === "all";
    const overallBoard = isOverall
      ? parseOverallBoard(requestedArena, requestedMode, method)
      : null;
    const cityBoard = isOverall
      ? null
      : parseBoard(requestedArena, requestedMode, city, lineId, method);
    if ((isOverall && !overallBoard) || (!isOverall && !cityBoard)) {
      return apiError(c, 422, "invalid_board", "排行榜参数不合法");
    }
    const arena = (overallBoard?.arena ?? cityBoard?.arena)!;
    const mode = (overallBoard?.mode ?? cityBoard?.mode)!;
    const rulesetVersion = (overallBoard?.rulesetVersion ??
      cityBoard?.rulesetVersion)!;
    const inputMethod = (overallBoard?.method ?? cityBoard?.method)!;

    const requestedPeriod = c.req.query("period") ?? "week";
    if (requestedPeriod !== "week" && requestedPeriod !== "all") {
      return apiError(c, 422, "invalid_period", "排行榜周期不合法");
    }
    const period = requestedPeriod as LeaderboardPeriod;
    const key = periodKey(period, now());
    const requestedLimit = Number(c.req.query("limit") ?? 50);
    if (!Number.isInteger(requestedLimit) || requestedLimit < 1) {
      return apiError(c, 422, "invalid_limit", "排行榜数量不合法");
    }
    const limit = Math.min(requestedLimit, 100);
    const rawCursor = c.req.query("cursor");
    const cursor = decodeCursor(rawCursor);
    if (rawCursor && !cursor) {
      return apiError(c, 422, "invalid_cursor", "排行榜游标不合法");
    }

    const afterCursorPredicate = afterCursorPredicateSql(mode);
    const rankOrder = rankingOrderSql(mode, rulesetVersion);
    const queryParams = {
      boardKey: cityBoard?.key ?? "",
      arena,
      mode,
      method: inputMethod,
      rulesetVersion,
      period,
      periodKey: key,
      hasCursor: cursor ? 1 : 0,
      cursorScore: cursor?.score ?? 0,
      cursorWpm: cursor?.wpm ?? 0,
      cursorAccuracyX10: cursor?.accuracyX10 ?? 0,
      cursorStations: cursor?.stationsCompleted ?? 0,
      cursorTargetUnits: cursor?.targetUnits ?? 0,
      cursorAchievedAt: cursor?.achievedAt ?? 0,
      cursorPlayerId: cursor?.playerId ?? "",
      queryLimit: limit + 1,
    };

    const rows = (
      isOverall
        ? db.prepare(
            `WITH ranked AS (
               SELECT e.*, p.public_tag, p.nickname,
                 ROW_NUMBER() OVER (
                   PARTITION BY e.player_id
                   ORDER BY ${rankOrder}
                 ) AS player_best_rank
               FROM leaderboard_entries e
               JOIN players p ON p.id = e.player_id
               WHERE e.arena = @arena
                 AND e.mode = @mode
                 AND e.input_method = @method
                 AND e.ruleset_version = @rulesetVersion
                 AND e.period = @period
                 AND e.period_key = @periodKey
                 AND e.status = 'visible'
             )
             SELECT * FROM ranked e
             WHERE e.player_best_rank = 1
               AND (
                 @hasCursor = 0 OR
                 ${afterCursorPredicate}
               )
             ORDER BY
               ${rankOrder}
             LIMIT @queryLimit`
          )
        : db.prepare(
            `SELECT e.*, p.public_tag, p.nickname
             FROM leaderboard_entries e
             JOIN players p ON p.id = e.player_id
             WHERE e.board_key = @boardKey
               AND e.period = @period
               AND e.period_key = @periodKey
               AND e.status = 'visible'
               AND (
                 @hasCursor = 0 OR
                 ${afterCursorPredicate}
               )
             ORDER BY
               ${rankOrder}
             LIMIT @queryLimit`
          )
    ).all(queryParams) as ListedEntryRow[];

    const hasMore = rows.length > limit;
    const visibleRows = hasMore ? rows.slice(0, limit) : rows;
    const rankOffset = cursor?.rank ?? 0;
    const items = visibleRows.map((row, index) =>
      serializeLeaderboardItem(row, rankOffset + index + 1, isOverall)
    );
    const last = visibleRows.at(-1);
    const nextCursor =
      hasMore && last
        ? encodeCursor({
            score: last.score,
            wpm: last.wpm,
            accuracyX10: last.accuracy_x10,
            stationsCompleted: last.stations_completed,
            targetUnits: last.target_units,
            achievedAt: last.achieved_at,
            playerId: last.player_id,
            rank: rankOffset + visibleRows.length,
          })
        : null;
    const total = (
      isOverall
        ? db
            .prepare(
              `WITH ranked AS (
                 SELECT e.player_id,
                   ROW_NUMBER() OVER (
                     PARTITION BY e.player_id
                     ORDER BY ${rankOrder}
                   ) AS player_best_rank
                 FROM leaderboard_entries e
                 WHERE e.arena = @arena
                   AND e.mode = @mode
                   AND e.input_method = @method
                   AND e.ruleset_version = @rulesetVersion
                   AND e.period = @period
                   AND e.period_key = @periodKey
                   AND e.status = 'visible'
               )
               SELECT COUNT(*) AS count FROM ranked WHERE player_best_rank = 1`
            )
            .get(queryParams)
        : db
            .prepare(
              `SELECT COUNT(*) AS count
               FROM leaderboard_entries
               WHERE board_key = ? AND period = ? AND period_key = ? AND status = 'visible'`
            )
            .get(cityBoard!.key, period, key)
    ) as { count: number };

    c.header("Cache-Control", "public, max-age=10, stale-while-revalidate=30");
    return c.json({
      board: {
        mode,
        arena,
        city: isOverall ? "all" : city,
        cityName: isOverall ? "全部城市" : cityBoard!.cityData.city,
        lineId: isOverall ? "all" : cityBoard!.lineId,
        lineName: isOverall
          ? mode === "loop"
            ? "跨城限时"
            : "跨城总榜"
          : (cityBoard!.line?.name ?? "全城冒险"),
        inputMethod,
        period,
        periodKey: key,
        rulesetVersion,
      },
      items,
      totalPlayers: total.count,
      nextCursor,
    });
  });

  app.get(`${API_BASE}/me`, (c) => {
    const player = findPlayer(c);
    if (!player) {
      return apiError(c, 401, "guest_required", "完成一局排位后即可设置昵称");
    }
    c.header("Cache-Control", "private, no-store");
    return c.json({ player: publicPlayer(player) });
  });

  app.patch(`${API_BASE}/me`, async (c) => {
    const player = findPlayer(c);
    if (!player) {
      return apiError(c, 401, "guest_required", "匿名玩家凭据已失效");
    }
    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return apiError(c, 400, "invalid_json", "请求不是有效的 JSON");
    }
    const nickname = normalizeNickname((body as { nickname?: unknown }).nickname);
    if (!nickname) {
      return apiError(c, 422, "invalid_nickname", "昵称需为 2–12 个字符");
    }
    db.prepare("UPDATE players SET nickname = ?, last_seen_at = ? WHERE id = ?").run(
      nickname,
      now(),
      player.id
    );
    c.header("Cache-Control", "private, no-store");
    return c.json({ player: { nickname, tag: player.public_tag } });
  });

  // Move the current player's AI-arena entries back to the human arena.
  // Only allowed if WPM ≤ 600（与人榜超速改道阈值一致：>600 进 AI 榜）。
  app.post(`${API_BASE}/me/claim-human`, async (c) => {
    const player = findPlayer(c);
    if (!player) {
      return apiError(c, 401, "guest_required", "匿名玩家凭据已失效");
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return apiError(c, 400, "invalid_json", "请求不是有效的 JSON");
    }
    const value = body as Record<string, unknown>;
    const mode = typeof value.mode === "string" ? value.mode : "";
    const city = typeof value.city === "string" ? value.city : "";
    const lineId = typeof value.lineId === "string" ? value.lineId : "";
    const method = typeof value.method === "string" ? value.method : "";
    const period = typeof value.period === "string" ? value.period : "all";

    const aiBoard = parseBoard("ai", mode, city, lineId, method);
    const humanBoard = parseBoard("human", mode, city, lineId, method);
    if (
      !aiBoard ||
      !humanBoard ||
      (period !== "week" && period !== "all")
    ) {
      return apiError(c, 422, "invalid_board", "参数不合法");
    }

    // Find AI-arena entries for this player on this board
    const aiBoardKey = aiBoard.key;
    const humanBoardKey = humanBoard.key;

    const periods: LeaderboardPeriod[] =
      period === "week" ? ["week"] : ["week", "all"];
    const tx = db.transaction(() => {
      let moved = 0;
      for (const p of periods) {
        const periodKeyValue = p === "week" ? shanghaiWeekKey(now()) : "all";
        const entry = db
          .prepare(
            `SELECT * FROM leaderboard_entries
             WHERE board_key = ? AND period = ? AND period_key = ? AND player_id = ? AND status = 'visible'`
          )
          .get(aiBoardKey, p, periodKeyValue, player.id) as EntryRow | undefined;

        if (!entry) continue;
        if (entry.wpm > 600) continue;

        upsertPersonalBest(aiBoard.mode, aiBoard.rulesetVersion, {
          ...entry,
          board_key: humanBoardKey,
          bot_name: null,
        });
        db.prepare(
          `DELETE FROM leaderboard_entries
           WHERE board_key = ? AND period = ? AND period_key = ? AND player_id = ?`
        ).run(aiBoardKey, p, periodKeyValue, player.id);
        moved++;
      }

      if (period === "all" && moved > 0) {
        db.prepare(
          `UPDATE ranked_runs
           SET arena = 'human', board_key = ?, bot_name = NULL,
               result_json = CASE
                 WHEN json_valid(result_json)
                 THEN json_set(result_json, '$.arena', 'human', '$.botName', NULL)
                 ELSE result_json
               END
           WHERE player_id = ? AND board_key = ? AND status = 'ranked'
             AND CAST(json_extract(result_json, '$.wpm') AS INTEGER) <= 600`
        ).run(humanBoardKey, player.id, aiBoardKey);
      }
      return moved;
    });

    const moved = tx();
    c.header("Cache-Control", "no-store");
    return c.json({ moved });
  });

  // Local-only interactive fixture for "我不是 AI".
  // Visit in a browser to plant a claimable AI-arena entry as the current guest.
  app.get(`${API_BASE}/dev/claim-human-fixture`, (c) => {
    const host = (c.req.header("host") ?? "").split(":")[0]?.toLowerCase() ?? "";
    if (host !== "localhost" && host !== "127.0.0.1") {
      return apiError(c, 404, "endpoint_not_found", "找不到这个排行榜接口");
    }

    const frontendBase = (
      typeof c.req.query("frontend") === "string" && c.req.query("frontend")
        ? c.req.query("frontend")!
        : "http://localhost:3001"
    ).replace(/\/$/, "");
    const city = c.req.query("city") || "shenzhen";
    const lineId = c.req.query("lineId") || "1";
    const method = (c.req.query("method") || "quanpin") as InputMethod;
    if (!INPUT_METHODS.has(method)) {
      return apiError(c, 422, "invalid_board", "参数不合法");
    }

    const rawToken = "local-claim-human-test-token-v1";
    const playerId = "local-claim-human-test-player";
    const publicTag = "TESTME";
    const nickname = "测试本人";
    const timestamp = now();
    const weekKey = shanghaiWeekKey(timestamp);
    const aiBoardKey = boardKey("ai", "loop", city, lineId, method);
    const botBoardKey = aiBoardKey;

    const ensurePlayer = db.prepare(
      `INSERT INTO players (id, token_hash, public_tag, nickname, created_at, last_seen_at)
       VALUES (@id, @token_hash, @public_tag, @nickname, @created_at, @last_seen_at)
       ON CONFLICT(id) DO UPDATE SET
         token_hash = excluded.token_hash,
         public_tag = excluded.public_tag,
         nickname = excluded.nickname,
         last_seen_at = excluded.last_seen_at`
    );
    const upsertEntry = db.prepare(
      `INSERT INTO leaderboard_entries (
         board_key, period, period_key, player_id, scheme, bot_name,
         score, base_score, wpm, accuracy_x10, stations_completed, target_units,
         elapsed_ms, achieved_at, status,
         arena, mode, city, line_id, input_method, ruleset_version
       ) VALUES (
         @board_key, @period, @period_key, @player_id, @scheme, @bot_name,
         @score, @base_score, @wpm, @accuracy_x10, @stations_completed, 0,
         @elapsed_ms, @achieved_at, 'visible',
         @arena, @mode, @city, @line_id, @input_method, @ruleset_version
       )
       ON CONFLICT(board_key, period, period_key, player_id) DO UPDATE SET
         scheme = excluded.scheme,
         bot_name = excluded.bot_name,
         score = excluded.score,
         base_score = excluded.base_score,
         wpm = excluded.wpm,
         accuracy_x10 = excluded.accuracy_x10,
         stations_completed = excluded.stations_completed,
         elapsed_ms = excluded.elapsed_ms,
         achieved_at = excluded.achieved_at,
         status = 'visible',
         arena = excluded.arena,
         mode = excluded.mode,
         city = excluded.city,
         line_id = excluded.line_id,
         input_method = excluded.input_method,
         ruleset_version = excluded.ruleset_version`
    );
    const fixtureScope = boardScopeBind(aiBoardKey);

    db.transaction(() => {
      ensurePlayer.run({
        id: playerId,
        token_hash: sha256(rawToken),
        public_tag: publicTag,
        nickname,
        created_at: timestamp,
        last_seen_at: timestamp,
      });

      // Your claimable row (WPM 420 ≤ 600) — should show 「我不是 AI」.
      for (const [period, period_key] of [
        ["week", weekKey],
        ["all", "all"],
      ] as const) {
        upsertEntry.run({
          board_key: aiBoardKey,
          period,
          period_key,
          player_id: playerId,
          scheme: "none",
          bot_name: "本地测试脚本",
          score: 360,
          base_score: 360,
          wpm: 420,
          accuracy_x10: 980,
          stations_completed: 18,
          elapsed_ms: 60_000,
          achieved_at: timestamp,
          ...fixtureScope,
        });
      }

      // Filler AI rows so the board is not empty around you.
      const fillers = [
        {
          id: "local-ai-filler-fast",
          tag: "BOT001",
          nickname: "演示·极速AI",
          bot_name: "TurboTyper 9000",
          wpm: 2400,
          score: 2100,
          stations: 42,
        },
        {
          id: "local-ai-filler-mid",
          tag: "BOT002",
          nickname: "演示·中速AI",
          bot_name: "MetroScript",
          wpm: 980,
          score: 820,
          stations: 30,
        },
        {
          id: "local-ai-filler-slow",
          tag: "BOT003",
          nickname: "演示·慢速AI",
          bot_name: "sleepy-bot",
          wpm: 310,
          score: 250,
          stations: 12,
        },
      ];
      for (const filler of fillers) {
        ensurePlayer.run({
          id: filler.id,
          token_hash: sha256(`local-filler:${filler.id}`),
          public_tag: filler.tag,
          nickname: filler.nickname,
          created_at: timestamp,
          last_seen_at: timestamp,
        });
        for (const [period, period_key] of [
          ["week", weekKey],
          ["all", "all"],
        ] as const) {
          upsertEntry.run({
            board_key: botBoardKey,
            period,
            period_key,
            player_id: filler.id,
            scheme: "none",
            bot_name: filler.bot_name,
            score: filler.score,
            base_score: filler.score,
            wpm: filler.wpm,
            accuracy_x10: 995,
            stations_completed: filler.stations,
            elapsed_ms: 60_000,
            achieved_at: timestamp - 60_000,
            ...fixtureScope,
          });
        }
      }
    })();

    setCookie(c, GUEST_COOKIE, rawToken, {
      httpOnly: true,
      secure: false,
      sameSite: "Lax",
      path: "/",
      maxAge: 365 * 24 * 60 * 60,
    });

    const target = new URL(
      `${frontendBase}/leaderboard/${encodeURIComponent(city)}`
    );
    target.searchParams.set("arena", "ai");
    target.searchParams.set("mode", "loop");
    target.searchParams.set("method", method);
    target.searchParams.set("period", "week");
    target.searchParams.set("lineId", lineId);

    c.header("Cache-Control", "no-store");
    return c.redirect(target.toString(), 302);
  });

  // 用户上报站名/拼音拼写错误（游戏页入口；建议写法必填）
  app.post(`${API_BASE}/spelling-reports`, async (c) => {
    const ipKey = hashedIp(c);
    const hourRetry = checkRateLimit(
      `spell:hour:${ipKey}`,
      SPELLING_RATE_HOUR,
      60 * 60_000
    );
    if (hourRetry != null) {
      return apiError(c, 429, "rate_limited", "反馈过于频繁，请稍后再试", {
        retryAfterSeconds: hourRetry,
      });
    }
    const dayRetry = checkRateLimit(
      `spell:day:${ipKey}`,
      SPELLING_RATE_DAY,
      24 * 60 * 60_000
    );
    if (dayRetry != null) {
      return apiError(c, 429, "rate_limited", "今日反馈次数已达上限", {
        retryAfterSeconds: dayRetry,
      });
    }

    let body: unknown;
    try {
      body = await c.req.json();
    } catch {
      return apiError(c, 400, "invalid_json", "请求不是有效的 JSON");
    }
    const value = body as Record<string, unknown>;
    const city =
      typeof value.city === "string" ? value.city.trim().toLowerCase() : "";
    const stationName =
      typeof value.stationName === "string" ? value.stationName.trim() : "";
    const lineId =
      typeof value.lineId === "string" && value.lineId.trim()
        ? value.lineId.trim()
        : null;
    const fieldRaw =
      typeof value.field === "string" ? value.field.trim() : "";
    const field = SPELLING_FIELDS.has(fieldRaw as SpellingReportField)
      ? (fieldRaw as SpellingReportField)
      : null;
    const currentValue = normalizeSpellingText(
      value.currentValue,
      SPELLING_VALUE_MAX
    );
    const suggestedValue = field
      ? normalizeSuggestedValue(field, value.suggestedValue)
      : null;
    const noteRaw =
      value.note === undefined || value.note === null || value.note === ""
        ? null
        : normalizeSpellingText(value.note, SPELLING_NOTE_MAX);
    if (value.note != null && value.note !== "" && noteRaw === null) {
      return apiError(c, 422, "invalid_report", "补充说明不合法");
    }

    if (!city || !stationName || !field || !currentValue || !suggestedValue) {
      return apiError(
        c,
        422,
        "invalid_report",
        "请填写城市、站点、问题类型和必填的建议写法"
      );
    }
    if (suggestedValue === currentValue) {
      return apiError(
        c,
        422,
        "invalid_report",
        "建议写法需要与当前展示不同"
      );
    }

    const cityData = getCityData(city);
    if (!cityData) {
      return apiError(c, 422, "invalid_city", "城市不存在");
    }

    let matchedStation = cityData.lines
      .flatMap((line) => line.stations)
      .find((station) => station.name === stationName);
    if (!matchedStation && lineId) {
      const line = getLineData(city, lineId);
      matchedStation = line?.stations.find((s) => s.name === stationName);
    }
    if (!matchedStation) {
      return apiError(c, 422, "invalid_station", "该城市没有这个站点");
    }
    if (lineId) {
      const line = getLineData(city, lineId);
      if (!line) {
        return apiError(c, 422, "invalid_line", "线路不存在");
      }
      if (!line.stations.some((s) => s.name === stationName)) {
        return apiError(c, 422, "invalid_station", "该线路没有这个站点");
      }
    }

    const player = findPlayer(c);
    if (player) {
      const playerRetry = checkRateLimit(
        `spell:player:${player.id}`,
        SPELLING_RATE_HOUR,
        60 * 60_000
      );
      if (playerRetry != null) {
        return apiError(c, 429, "rate_limited", "反馈过于频繁，请稍后再试", {
          retryAfterSeconds: playerRetry,
        });
      }
    }

    const timestamp = now();
    // 1 小时内同站同字段同建议视为重复，直接返回已有记录
    const duplicate = db
      .prepare(
        `SELECT id FROM spelling_reports
         WHERE city = ? AND station_name = ? AND field = ?
           AND suggested_value = ? AND created_at >= ?
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(
        city,
        stationName,
        field,
        suggestedValue,
        timestamp - 60 * 60_000
      ) as { id: string } | undefined;
    if (duplicate) {
      c.header("Cache-Control", "no-store");
      return c.json({ id: duplicate.id, status: "open" as const }, 200);
    }

    let contextJson: string | null = null;
    if (value.context && typeof value.context === "object") {
      const ctx = value.context as Record<string, unknown>;
      const page =
        typeof ctx.page === "string"
          ? ctx.page.trim().slice(0, 40)
          : undefined;
      const inputMethod =
        typeof ctx.inputMethod === "string"
          ? ctx.inputMethod.trim().slice(0, 40)
          : undefined;
      contextJson = JSON.stringify({
        ...(page ? { page } : {}),
        ...(inputMethod ? { inputMethod } : {}),
      });
    }

    const id = randomUUID();
    db.prepare(
      `INSERT INTO spelling_reports (
         id, created_at, city, station_name, line_id, field,
         current_value, suggested_value, note, context_json,
         reporter_player_id, status
       ) VALUES (
         @id, @created_at, @city, @station_name, @line_id, @field,
         @current_value, @suggested_value, @note, @context_json,
         @reporter_player_id, 'open'
       )`
    ).run({
      id,
      created_at: timestamp,
      city,
      station_name: stationName,
      line_id: lineId,
      field,
      current_value: currentValue,
      suggested_value: suggestedValue,
      note: noteRaw,
      context_json: contextJson,
      reporter_player_id: player?.id ?? null,
    });

    c.header("Cache-Control", "no-store");
    return c.json({ id, status: "open" as const }, 201);
  });

  app.notFound((c) =>
    apiError(c, 404, "endpoint_not_found", "找不到这个排行榜接口")
  );
  app.onError((error, c) => {
    console.error(`[leaderboard] ${c.get("requestId")}`, error);
    return apiError(c, 500, "internal_error", "排行榜服务暂时不可用");
  });

  return app;
}
