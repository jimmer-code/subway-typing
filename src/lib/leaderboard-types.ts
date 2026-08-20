import type { InputMethod, ShuangpinScheme } from "./types";

export type LeaderboardPeriod = "week" | "all";
export type RankedMode = "loop" | "adventure";
export type Arena = "human" | "ai";

export const LEADERBOARD_RULESET_VERSIONS: Record<RankedMode, string> = {
  loop: "1",
  adventure: "2",
};

/** Compatibility value for callers that still expect the loop/global version. */
export const LEADERBOARD_RULESET_VERSION = LEADERBOARD_RULESET_VERSIONS.loop;

export interface RankedInputEvent {
  atMs: number;
  type: "key" | "commit" | "backspace";
  value?: string;
}

export interface PublicPlayer {
  nickname: string;
  tag: string;
}

export interface RankedRun {
  runId: string;
  mode: RankedMode;
  arena: Arena;
  expiresAt: number;
  rulesetVersion: string;
  player: PublicPlayer;
  powChallenge: string | null;
}

export interface RankedFinishResult {
  status: "ranked" | "quarantined";
  arena: Arena;
  score: number;
  baseScore: number;
  wpm: number;
  accuracy: number;
  stationsCompleted: number;
  targetUnits: number;
  elapsedMs: number;
  player: PublicPlayer;
  botName: string | null;
  personalBest: {
    week: boolean;
    allTime: boolean;
  };
  ranks: {
    week: number | null;
    allTime: number | null;
  };
}

export type RankedSubmissionState =
  | { status: "idle" }
  | { status: "submitting" }
  | { status: "accepted"; result: RankedFinishResult }
  | { status: "error"; message: string };

export function leaderboardArena(
  selectedArena: Arena,
  submission?: RankedSubmissionState
): Arena {
  return submission?.status === "accepted"
    ? submission.result.arena
    : selectedArena;
}

export interface LeaderboardEntry {
  rank: number;
  nickname: string;
  playerTag: string;
  scheme: ShuangpinScheme | null;
  botName: string | null;
  score: number;
  baseScore: number;
  wpm: number;
  accuracy: number;
  stationsCompleted: number;
  targetUnits: number;
  elapsedMs: number;
  achievedAt: number;
  city?: string;
  cityName?: string;
  lineId?: string;
  lineName?: string;
}

export interface LeaderboardResponse {
  board: {
    mode: RankedMode;
    arena: Arena;
    city: string;
    cityName: string;
    lineId: string;
    lineName: string;
    inputMethod: InputMethod;
    period: LeaderboardPeriod;
    periodKey: string;
    rulesetVersion: string;
  };
  items: LeaderboardEntry[];
  totalPlayers: number;
  nextCursor: string | null;
}

export interface LeaderboardMeResponse {
  player: PublicPlayer;
}

export interface LeaderboardApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId: string;
  };
}

/** 游戏页「拼写有误」反馈字段 */
export type SpellingReportField =
  | "jyutping"
  | "fullPinyin"
  | "pinyin"
  | "name"
  | "other";

export interface SpellingReportRequest {
  city: string;
  stationName: string;
  lineId?: string;
  field: SpellingReportField;
  currentValue: string;
  /** 必填：用户认为正确的写法 */
  suggestedValue: string;
  note?: string;
  context?: {
    page?: string;
    inputMethod?: string;
  };
}

export interface SpellingReportResponse {
  id: string;
  status: "open";
}
