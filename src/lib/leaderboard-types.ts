import type { InputMethod, ShuangpinScheme } from "./types";

export type LeaderboardPeriod = "week" | "all";
export type RankedMode = "loop" | "adventure";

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
  expiresAt: number;
  rulesetVersion: string;
  player: PublicPlayer;
}

export interface RankedFinishResult {
  status: "ranked" | "quarantined";
  score: number;
  baseScore: number;
  wpm: number;
  accuracy: number;
  stationsCompleted: number;
  targetUnits: number;
  elapsedMs: number;
  player: PublicPlayer;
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

export interface LeaderboardEntry {
  rank: number;
  nickname: string;
  playerTag: string;
  scheme: ShuangpinScheme | null;
  score: number;
  baseScore: number;
  wpm: number;
  accuracy: number;
  stationsCompleted: number;
  targetUnits: number;
  elapsedMs: number;
  achievedAt: number;
}

export interface LeaderboardResponse {
  board: {
    mode: RankedMode;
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
