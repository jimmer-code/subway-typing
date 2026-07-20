import type { InputMethod, ShuangpinScheme } from "./types";

export const PK_API_BASE = "/api/pk/v1";
export const PK_DURATION_SECONDS = 60;
export const PK_QUEUE_TTL_MS = 120_000;
export const PK_MATCH_READY_MS = 20_000;

/** 快速匹配取消原因：对手离开 / 对手未准备 / 本人准备超时 */
export type PkMatchCancelReason =
  | "peer_left"
  | "peer_not_ready"
  | "ready_timeout";

export type PkRole = "host" | "guest";
export type PkRoomState =
  | "waiting"
  | "ready"
  | "countdown"
  | "playing"
  | "finished";

export interface PkRoomConfig {
  city: string;
  lineId: string;
  inputMethod: InputMethod;
  shuangpinScheme: ShuangpinScheme;
  durationSeconds: typeof PK_DURATION_SECONDS;
}

export interface PkProgress {
  seq: number;
  stationsCompleted: number;
  currentStationIndex: number;
  currentTargetTyped: number;
  currentTargetTotal: number;
  wpm: number;
  accuracy: number;
}

export function pkJourneyPosition(
  progress: Pick<
    PkProgress,
    "currentStationIndex" | "currentTargetTyped" | "currentTargetTotal"
  >
): number {
  if (progress.currentStationIndex <= 0) return 0;
  const targetProgress =
    progress.currentTargetTotal > 0
      ? Math.max(
          0,
          Math.min(
            1,
            progress.currentTargetTyped / progress.currentTargetTotal
          )
        )
      : 0;
  return progress.currentStationIndex - 1 + targetProgress;
}

export interface PkFinalResult {
  score: number;
  wpm: number;
  accuracy: number;
  stationsCompleted: number;
}

export type PkClientMessage =
  | {
      type: "create_room";
      nickname: string;
      config: PkRoomConfig;
    }
  | {
      type: "join_room";
      nickname: string;
      roomCode: string;
    }
  | {
      type: "join_queue";
      nickname: string;
      inputMethod: InputMethod;
    }
  | { type: "cancel_queue" }
  | { type: "ready" }
  | ({ type: "progress" } & PkProgress)
  | ({ type: "finish" } & PkFinalResult)
  | { type: "leave" };

export type PkServerMessage =
  | {
      type: "room_created";
      role: "host";
      roomCode: string;
      config: PkRoomConfig;
      expiresInMs: number;
    }
  | {
      type: "room_joined";
      role: "guest";
      roomCode: string;
      config: PkRoomConfig;
      peerNickname: string;
    }
  | {
      type: "peer_joined";
      peerNickname: string;
    }
  | {
      type: "queue_joined";
      ticketId: string;
      joinedAt: number;
      expiresInMs: number;
      queuedPlayers: number;
    }
  | {
      type: "queue_status";
      queuedPlayers: number;
    }
  | {
      type: "match_found";
      role: PkRole;
      matchId: string;
      config: PkRoomConfig;
      peerNickname: string;
      readyExpiresInMs: number;
    }
  | {
      type: "match_cancelled";
      reason: PkMatchCancelReason;
      requeued: boolean;
    }
  | {
      type: "ready_state";
      hostReady: boolean;
      guestReady: boolean;
    }
  | {
      type: "start";
      matchId: string;
      countdownMs: number;
    }
  | ({
      type: "peer_progress";
      peerNickname: string;
    } & PkProgress)
  | {
      type: "match_result";
      matchId: string;
      winner: PkRole | "draw";
      results: Record<PkRole, PkFinalResult>;
    }
  | {
      type: "peer_left";
      message: string;
    }
  | {
      type: "error";
      code: string;
      message: string;
      recoverable: boolean;
    };

export interface PkHealth {
  status: "ok";
  rooms: number;
  connections: number;
  activePlayers: number;
  playingRooms: number;
  queuedPlayers: number;
  matchedReadyRooms: number;
  maxRooms: number;
  maxConnections: number;
}

export interface PkUsagePeriod {
  uniquePlayers: number;
  playersEntered: number;
  roomsCreated: number;
  roomsPaired: number;
  matchesStarted: number;
  matchesCompleted: number;
}

/** 快速匹配等待时长固定桶（毫秒边界：≤5s / 6–15s / 16–30s / 31–60s / 61–120s） */
export interface PkQuickWaitBuckets {
  le5s: number;
  s6To15: number;
  s16To30: number;
  s31To60: number;
  s61To120: number;
}

export interface PkQuickUsagePeriod {
  queueJoined: number;
  queueCancelled: number;
  queueTimedOut: number;
  matchesFound: number;
  readyTimedOut: number;
  matchesStarted: number;
  matchesCompleted: number;
  waitMsTotal: number;
  waitCount: number;
  waitBuckets: PkQuickWaitBuckets;
}

export interface PkQuickUsageStats {
  today: PkQuickUsagePeriod;
  last7Days: PkQuickUsagePeriod;
  allTime: PkQuickUsagePeriod;
}

export interface PkUsageStats {
  status: "ok";
  generatedAt: string;
  timezone: "Asia/Shanghai";
  uniquePlayersAreApproximate: true;
  live: PkHealth;
  today: PkUsagePeriod;
  last7Days: PkUsagePeriod;
  allTime: PkUsagePeriod;
  quick: PkQuickUsageStats;
}

export interface PkOpponentView {
  nickname: string;
  progress?: PkProgress;
}

export type PkResultView =
  | {
      status: "waiting";
      opponentNickname: string;
    }
  | {
      status: "complete";
      outcome: "win" | "lose" | "draw";
      opponentNickname: string;
      opponentResult: PkFinalResult;
    };
