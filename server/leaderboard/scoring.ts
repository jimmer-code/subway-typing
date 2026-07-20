import {
  createMatchState,
  getStationTarget,
  handleBackspace,
  matchHanziChunk,
  matchInput,
} from "../../src/lib/typing-engine";
import { countAdventureTargetUnits } from "../../src/lib/adventure-ranking";
import { getLineData } from "../../src/lib/metro-data";
import type {
  Arena,
  RankedInputEvent,
  RankedMode,
} from "../../src/lib/leaderboard-types";
import type { InputMethod, ShuangpinScheme } from "../../src/lib/types";

const LATIN_KEY_RE = /^[a-z0-9; ]$/;
const MAX_LOOP_EVENT_TIME_MS = 60_500;
const MAX_ADVENTURE_EVENT_TIME_MS = 40 * 60_000;

export class ReplayValidationError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details?: unknown
  ) {
    super(message);
  }
}

export interface ReplayRankedRunInput {
  mode: RankedMode;
  arena?: Arena;
  city: string;
  lineId: string;
  stationNames?: string[];
  inputMethod: InputMethod;
  scheme: ShuangpinScheme;
  rulesetVersion?: string;
  events: RankedInputEvent[];
}

export interface ReplayedScore {
  score: number;
  wpm: number;
  accuracy: number;
  totalKeys: number;
  correctKeys: number;
  wrongKeys: number;
  stationsCompleted: number;
  targetUnits: number;
  elapsedMs: number;
  completedLine: boolean;
  suspiciousReason: string | null;
}

function romanizedTargetFormatForRuleset(
  mode: RankedMode,
  rulesetVersion: string | undefined
) {
  if (rulesetVersion == null) return "spaced" as const;
  const usesSpacedTargets =
    mode === "loop"
      ? rulesetVersion !== "1"
      : rulesetVersion !== "1" && rulesetVersion !== "2";
  return usesSpacedTargets ? ("spaced" as const) : ("compact" as const);
}

export function resolveRankedStations(
  input: Pick<ReplayRankedRunInput, "mode" | "city" | "lineId" | "stationNames">
) {
  const line = getLineData(input.city, input.lineId);
  if (!line) {
    throw new ReplayValidationError("line_not_found", "找不到这条地铁线路");
  }

  let routeStations = line.stations;
  if (input.mode === "adventure") {
    if (!Array.isArray(input.stationNames) || input.stationNames.length < 2) {
      throw new ReplayValidationError(
        "invalid_adventure_route",
        "冒险路线至少需要两个连续站点"
      );
    }
    const routeIndices = input.stationNames.map((stationName) =>
      line.stations.findIndex((station) => station.name === stationName)
    );
    const direction = routeIndices[1] - routeIndices[0];
    if (
      routeIndices.some((index) => index < 0) ||
      (direction !== 1 && direction !== -1) ||
      routeIndices.some(
        (index, position) =>
          position > 0 && index - routeIndices[position - 1] !== direction
      )
    ) {
      throw new ReplayValidationError(
        "invalid_adventure_route",
        "冒险路线必须是同一线路上的连续站点"
      );
    }
    routeStations = routeIndices.map((index) => line.stations[index]);
  }
  return routeStations;
}

export function replayRankedRun(input: ReplayRankedRunInput): ReplayedScore {
  const routeStations = resolveRankedStations(input);
  const romanizedTargetFormat = romanizedTargetFormatForRuleset(
    input.mode,
    input.rulesetVersion
  );
  const targetUnits = countAdventureTargetUnits(
    routeStations,
    input.inputMethod,
    input.scheme,
    romanizedTargetFormat
  );
  if (!Array.isArray(input.events) || input.events.length > 5_000) {
    throw new ReplayValidationError(
      "invalid_event_count",
      "输入轨迹数量不合法"
    );
  }

  const maxEventTimeMs =
    input.mode === "loop"
      ? MAX_LOOP_EVENT_TIME_MS
      : MAX_ADVENTURE_EVENT_TIME_MS;

  let stationIndex = 0;
  let matchState = createMatchState(
    getStationTarget(
      routeStations[0],
      input.inputMethod,
      input.scheme,
      romanizedTargetFormat
    ),
    input.inputMethod === "hanzi"
  );
  let lastAtMs = 0;
  let totalKeys = 0;
  let correctKeys = 0;
  let wrongKeys = 0;
  let stationsCompleted = 0;
  let completedAtMs: number | null = null;

  const advanceIfComplete = (atMs: number) => {
    if (!matchState.isComplete) return;
    stationsCompleted += 1;
    stationIndex += 1;
    if (stationIndex >= routeStations.length) {
      completedAtMs = atMs;
      return;
    }
    matchState = createMatchState(
      getStationTarget(
        routeStations[stationIndex],
        input.inputMethod,
        input.scheme,
        romanizedTargetFormat
      ),
      input.inputMethod === "hanzi"
    );
  };

  for (const event of input.events) {
    if (completedAtMs != null) break;
    if (
      !Number.isInteger(event.atMs) ||
      event.atMs < lastAtMs ||
      event.atMs < 0 ||
      event.atMs > maxEventTimeMs
    ) {
      throw new ReplayValidationError(
        "invalid_event_time",
        "输入轨迹时间不合法"
      );
    }
    lastAtMs = event.atMs;

    // 60 秒之后的少量调度漂移允许上传，但不再计入成绩。
    if (input.mode === "loop" && event.atMs > 60_000) continue;

    if (event.type === "backspace") {
      matchState = handleBackspace(matchState);
      continue;
    }

    if (event.type === "key") {
      if (input.inputMethod === "hanzi") {
        throw new ReplayValidationError(
          "invalid_event_type",
          "汉字模式不能提交字母按键事件"
        );
      }
      const key = event.value?.toLowerCase() ?? "";
      if (!LATIN_KEY_RE.test(key)) {
        throw new ReplayValidationError("invalid_key", "输入轨迹包含非法按键");
      }
      const beforeLength = matchState.typed.length;
      matchState = matchInput(matchState, key);
      const correct = matchState.typed.length > beforeLength;
      totalKeys += 1;
      correctKeys += correct ? 1 : 0;
      wrongKeys += correct ? 0 : 1;
      advanceIfComplete(event.atMs);
      continue;
    }

    if (event.type === "commit") {
      if (input.inputMethod !== "hanzi") {
        throw new ReplayValidationError(
          "invalid_event_type",
          "拼音模式不能提交汉字上屏事件"
        );
      }
      const value = event.value ?? "";
      if (value.length === 0 || [...value].length > 32) {
        throw new ReplayValidationError(
          "invalid_commit",
          "汉字上屏内容不合法"
        );
      }
      const result = matchHanziChunk(matchState, value);
      matchState = result.state;
      totalKeys += result.correctCount + result.wrongCount;
      correctKeys += result.correctCount;
      wrongKeys += result.wrongCount;
      advanceIfComplete(event.atMs);
      continue;
    }

    throw new ReplayValidationError(
      "invalid_event_type",
      "输入轨迹包含未知事件"
    );
  }

  const completedLine = completedAtMs != null;
  const elapsedMs = completedLine
    ? Math.max(completedAtMs ?? 1, 1)
    : input.mode === "loop"
      ? 60_000
      : Math.max(lastAtMs, 1);
  const elapsedMinutes = elapsedMs / 60_000;
  const wpmRaw = elapsedMinutes > 0 ? correctKeys / elapsedMinutes : 0;
  const accuracy01 = totalKeys > 0 ? correctKeys / totalKeys : 1;
  const scoreRaw = wpmRaw * accuracy01 * accuracy01;
  const wpm = Math.round(wpmRaw);
  const accuracy = Math.round(accuracy01 * 1_000) / 10;
  const score = Math.round(scoreRaw);

  let suspiciousReason: string | null = null;
  const arena: Arena = input.arena ?? "human";
  // Human arena: WPM > 600 → auto-redirect to AI arena. AI arena: no limit.
  if (arena === "human" && wpm > 600) suspiciousReason = "impossible_speed";
  if (completedLine && elapsedMs < 1_000 && correctKeys >= 20) {
    suspiciousReason = "impossible_completion_time";
  }

  return {
    score,
    wpm,
    accuracy,
    totalKeys,
    correctKeys,
    wrongKeys,
    stationsCompleted,
    targetUnits,
    elapsedMs,
    completedLine,
    suspiciousReason,
  };
}
