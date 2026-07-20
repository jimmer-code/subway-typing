import {
  PK_DURATION_SECONDS,
  type PkClientMessage,
  type PkFinalResult,
  type PkProgress,
  type PkRoomConfig,
} from "../../src/lib/pk-types";
import type { InputMethod, ShuangpinScheme } from "../../src/lib/types";
import {
  INPUT_METHODS as SUPPORTED_INPUT_METHODS,
  inputMethodIsAvailable,
} from "../../src/lib/input-method";

const INPUT_METHODS = new Set<InputMethod>(SUPPORTED_INPUT_METHODS);
const SHUANGPIN_SCHEMES = new Set<ShuangpinScheme>([
  "xiaohe",
  "ziranma",
  "sogou",
  "microsoft",
  "pinyinjiajia",
  "abc",
]);
const ROOM_CODE_RE = /^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/;
const CONTROL_OR_FORMAT_RE = /[\p{Cc}\p{Cf}]/u;

type ParseResult =
  | { ok: true; message: PkClientMessage }
  | { ok: false; code: string; message: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(
  value: unknown,
  min: number,
  max: number
): number | null {
  return typeof value === "number" &&
    Number.isFinite(value) &&
    value >= min &&
    value <= max
    ? value
    : null;
}

function integer(value: unknown, min: number, max: number): number | null {
  const number = finiteNumber(value, min, max);
  return number !== null && Number.isInteger(number) ? number : null;
}

function roomConfig(value: unknown): PkRoomConfig | null {
  if (!isRecord(value)) return null;
  if (
    typeof value.city !== "string" ||
    typeof value.lineId !== "string" ||
    !INPUT_METHODS.has(value.inputMethod as InputMethod) ||
    !inputMethodIsAvailable(
      value.city,
      value.inputMethod as InputMethod
    ) ||
    !SHUANGPIN_SCHEMES.has(value.shuangpinScheme as ShuangpinScheme) ||
    value.durationSeconds !== PK_DURATION_SECONDS
  ) {
    return null;
  }
  return {
    city: value.city,
    lineId: value.lineId,
    inputMethod: value.inputMethod as InputMethod,
    shuangpinScheme: value.shuangpinScheme as ShuangpinScheme,
    durationSeconds: PK_DURATION_SECONDS,
  };
}

function progress(value: Record<string, unknown>): PkProgress | null {
  const seq = integer(value.seq, 1, Number.MAX_SAFE_INTEGER);
  const stationsCompleted = integer(value.stationsCompleted, 0, 10_000);
  const currentStationIndex = integer(value.currentStationIndex, 0, 10_000);
  const currentTargetTyped = integer(value.currentTargetTyped, 0, 10_000);
  const currentTargetTotal = integer(value.currentTargetTotal, 0, 10_000);
  const wpm = finiteNumber(value.wpm, 0, 5_000);
  const accuracy = finiteNumber(value.accuracy, 0, 100);
  if (
    seq === null ||
    stationsCompleted === null ||
    currentStationIndex === null ||
    currentTargetTyped === null ||
    currentTargetTotal === null ||
    currentTargetTyped > currentTargetTotal ||
    wpm === null ||
    accuracy === null
  ) {
    return null;
  }
  return {
    seq,
    stationsCompleted,
    currentStationIndex,
    currentTargetTyped,
    currentTargetTotal,
    wpm,
    accuracy,
  };
}

function finalResult(value: Record<string, unknown>): PkFinalResult | null {
  const score = integer(value.score, 0, 1_000_000);
  const wpm = finiteNumber(value.wpm, 0, 5_000);
  const accuracy = finiteNumber(value.accuracy, 0, 100);
  const stationsCompleted = integer(value.stationsCompleted, 0, 10_000);
  if (
    score === null ||
    wpm === null ||
    accuracy === null ||
    stationsCompleted === null
  ) {
    return null;
  }
  return { score, wpm, accuracy, stationsCompleted };
}

export function normalizePkNickname(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const nickname = value.trim().normalize("NFKC");
  if (CONTROL_OR_FORMAT_RE.test(nickname)) return null;
  const length = [
    ...new Intl.Segmenter("zh-CN", { granularity: "grapheme" }).segment(
      nickname
    ),
  ].length;
  return length >= 2 && length <= 12 ? nickname : null;
}

export function normalizeRoomCode(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const code = value.trim().toUpperCase();
  return ROOM_CODE_RE.test(code) ? code : null;
}

export function parsePkClientMessage(raw: unknown): ParseResult {
  if (typeof raw !== "string") {
    return {
      ok: false,
      code: "binary_not_supported",
      message: "联机消息必须使用文本格式",
    };
  }

  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { ok: false, code: "invalid_json", message: "消息不是有效的 JSON" };
  }
  if (!isRecord(value) || typeof value.type !== "string") {
    return { ok: false, code: "invalid_message", message: "消息格式不正确" };
  }

  if (value.type === "create_room") {
    const nickname = normalizePkNickname(value.nickname);
    const config = roomConfig(value.config);
    if (!nickname || !config) {
      return {
        ok: false,
        code: "invalid_create_room",
        message: "昵称或房间设置不正确",
      };
    }
    return { ok: true, message: { type: "create_room", nickname, config } };
  }

  if (value.type === "join_room") {
    const nickname = normalizePkNickname(value.nickname);
    const roomCode = normalizeRoomCode(value.roomCode);
    if (!nickname || !roomCode) {
      return {
        ok: false,
        code: "invalid_join_room",
        message: "昵称或配对码不正确",
      };
    }
    return {
      ok: true,
      message: { type: "join_room", nickname, roomCode },
    };
  }

  if (value.type === "join_queue") {
    const nickname = normalizePkNickname(value.nickname);
    if (!nickname || !INPUT_METHODS.has(value.inputMethod as InputMethod)) {
      return {
        ok: false,
        code: "invalid_join_queue",
        message: "昵称或输入方式不正确",
      };
    }
    return {
      ok: true,
      message: {
        type: "join_queue",
        nickname,
        inputMethod: value.inputMethod as InputMethod,
      },
    };
  }

  if (
    value.type === "ready" ||
    value.type === "leave" ||
    value.type === "cancel_queue"
  ) {
    return { ok: true, message: { type: value.type } };
  }

  if (value.type === "progress") {
    const parsed = progress(value);
    return parsed
      ? { ok: true, message: { type: "progress", ...parsed } }
      : {
          ok: false,
          code: "invalid_progress",
          message: "进度数据不正确",
        };
  }

  if (value.type === "finish") {
    const parsed = finalResult(value);
    return parsed
      ? { ok: true, message: { type: "finish", ...parsed } }
      : {
          ok: false,
          code: "invalid_finish",
          message: "结算数据不正确",
        };
  }

  return {
    ok: false,
    code: "unknown_message",
    message: "不支持这种联机消息",
  };
}
