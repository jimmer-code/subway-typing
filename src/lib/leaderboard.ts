import type {
  Arena,
  LeaderboardApiErrorBody,
  LeaderboardMeResponse,
  LeaderboardPeriod,
  LeaderboardResponse,
  RankedMode,
  RankedFinishResult,
  RankedInputEvent,
  RankedRun,
  SpellingReportRequest,
  SpellingReportResponse,
} from "./leaderboard-types";
import type { InputMethod, ShuangpinScheme } from "./types";

const API_BASE = (
  process.env.NEXT_PUBLIC_LEADERBOARD_API_URL ?? "/api/leaderboard/v1"
).replace(/\/$/, "");

export class LeaderboardApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly requestId?: string
  ) {
    super(message);
  }
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: "include",
    headers: {
      Accept: "application/json",
      ...init?.headers,
    },
  });
  if (!response.ok) {
    let errorBody: LeaderboardApiErrorBody | null = null;
    try {
      errorBody = (await response.json()) as LeaderboardApiErrorBody;
    } catch {
      // The API may be offline or a reverse proxy may have returned HTML.
    }
    throw new LeaderboardApiError(
      response.status,
      errorBody?.error.code ?? "leaderboard_unavailable",
      errorBody?.error.message ?? "排行榜服务暂时不可用",
      errorBody?.error.requestId
    );
  }
  return (await response.json()) as T;
}

export function createRankedRun(input: {
  mode: RankedMode;
  arena?: Arena;
  city: string;
  lineId: string;
  inputMethod: InputMethod;
  shuangpinScheme: ShuangpinScheme;
  stationNames?: string[];
  botName?: string;
}): Promise<RankedRun> {
  return apiFetch<RankedRun>("/runs", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export async function solvePow(challenge: string): Promise<string> {
  // Find a nonce where SHA-256(challenge:nonce) starts with "0" (4 leading zero bits)
  // ~16 attempts on average, takes 5-50ms — trivial for real browsers, a gate for naive bots
  const encoder = new TextEncoder();
  for (let nonce = 0; ; nonce++) {
    const data = encoder.encode(`${challenge}:${nonce}`);
    const hashBuffer = await crypto.subtle.digest("SHA-256", data);
    const hashHex = Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    if (hashHex.startsWith("0")) {
      return String(nonce);
    }
  }
}

export async function finishRankedRun(
  runId: string,
  events: RankedInputEvent[],
  idempotencyKey: string,
  options?: { arena?: Arena; botName?: string; powSolution?: string }
): Promise<RankedFinishResult> {
  const body: Record<string, unknown> = { events };
  if (options?.arena) body.arena = options.arena;
  if (options?.botName) body.botName = options.botName;
  if (options?.powSolution) body.powSolution = options.powSolution;
  return apiFetch<RankedFinishResult>(`/runs/${runId}/finish`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(body),
  });
}

export function leaderboardUrl(input: {
  arena: Arena;
  mode: RankedMode;
  city: string;
  lineId?: string;
  method: InputMethod;
  period: LeaderboardPeriod;
  limit?: number;
  cursor?: string;
}): string {
  const query = new URLSearchParams({
    arena: input.arena,
    mode: input.mode,
    city: input.city,
    method: input.method,
    period: input.period,
    limit: String(input.limit ?? 50),
  });
  if (input.lineId) query.set("lineId", input.lineId);
  if (input.cursor) query.set("cursor", input.cursor);
  return `${API_BASE}/entries?${query}`;
}

export async function fetchLeaderboard(url: string): Promise<LeaderboardResponse> {
  const response = await fetch(url, {
    credentials: "include",
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new LeaderboardApiError(
      response.status,
      "leaderboard_unavailable",
      "排行榜加载失败"
    );
  }
  return (await response.json()) as LeaderboardResponse;
}

export function fetchLeaderboardMe(): Promise<LeaderboardMeResponse> {
  return apiFetch<LeaderboardMeResponse>("/me");
}

export function updateLeaderboardNickname(
  nickname: string
): Promise<LeaderboardMeResponse> {
  return apiFetch<LeaderboardMeResponse>("/me", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ nickname }),
  });
}

export function claimHuman(input: {
  mode: RankedMode;
  city: string;
  lineId?: string;
  method: InputMethod;
  period?: LeaderboardPeriod;
}): Promise<{ moved: number }> {
  return apiFetch<{ moved: number }>("/me/claim-human", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}

export function submitSpellingReport(
  input: SpellingReportRequest
): Promise<SpellingReportResponse> {
  return apiFetch<SpellingReportResponse>("/spelling-reports", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
}
