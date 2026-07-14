import type { InputMethod, ShuangpinScheme, Station } from "./types";
import { quanpinToShuangpin } from "./shuangpin";

/**
 * 打字匹配状态 —— 对齐 densyatyping 罗马字引擎：
 * - 正确键：追加到 accepted
 * - 错误键：不写入 accepted，只闪 miss，且同一位置只计一次 miss
 * - 不需要退格才能继续
 */
export interface MatchState {
  /** 用户需要敲的完整目标串（全拼或双拼键） */
  target: string;
  /** 已正确输入部分 */
  typed: string;
  /** 剩余目标 */
  remaining: string;
  isComplete: boolean;
  /** 当前是否显示 miss 红闪（下一待敲字符） */
  missFlash: boolean;
  missCount: number;
  /** 当前位置是否已计过 miss（避免连砸错误键刷屏计数） */
  missAlreadyCountedHere: boolean;
}

/** 根据输入方式生成站点目标串 */
export function getStationTarget(
  station: Station,
  method: InputMethod,
  scheme: ShuangpinScheme
): string {
  if (method === "shuangpin") {
    // 优先用带空格的 fullPinyin 拆音节，双拼更准
    const source = station.fullPinyin || station.pinyin;
    return quanpinToShuangpin(source, scheme);
  }
  return station.pinyin.toLowerCase().replace(/[^a-z]/g, "");
}

export function createMatchState(target: string): MatchState {
  const t = target.toLowerCase();
  return {
    target: t,
    typed: "",
    remaining: t,
    isComplete: t.length === 0,
    missFlash: false,
    missCount: 0,
    missAlreadyCountedHere: false,
  };
}

/**
 * 处理单键（对齐 densyatyping Ot）：
 * - 错键：不 append，missFlash=true，missCount+1（同位置只加一次）
 * - 对键：append，清除 missFlash
 */
export function matchInput(state: MatchState, char: string): MatchState {
  if (state.isComplete) return state;

  const key = char.toLowerCase();
  if (key.length !== 1 || !/[a-z]/.test(key)) return state;

  const expected = state.remaining.charAt(0);
  if (!expected) return state;

  if (key !== expected) {
    // 错误：不写入 typed（和原版一致）
    if (state.missAlreadyCountedHere) {
      return { ...state, missFlash: true };
    }
    return {
      ...state,
      missFlash: true,
      missCount: state.missCount + 1,
      missAlreadyCountedHere: true,
    };
  }

  const newTyped = state.typed + key;
  const remaining = state.target.slice(newTyped.length);
  const isComplete = remaining.length === 0;

  return {
    target: state.target,
    typed: newTyped,
    remaining,
    isComplete,
    missFlash: false,
    missCount: state.missCount,
    missAlreadyCountedHere: false,
  };
}

/** 可选：允许退格撤销正确输入（原版罗马字一般不需要，保留作辅助） */
export function handleBackspace(state: MatchState): MatchState {
  if (state.typed.length === 0) {
    return { ...state, missFlash: false, missAlreadyCountedHere: false };
  }
  const newTyped = state.typed.slice(0, -1);
  return {
    target: state.target,
    typed: newTyped,
    remaining: state.target.slice(newTyped.length),
    isComplete: false,
    missFlash: false,
    missCount: state.missCount,
    missAlreadyCountedHere: false,
  };
}

export interface TypingSession {
  startTime: number;
  totalKeys: number;
  correctKeys: number;
  wrongKeys: number;
  stationsCompleted: number;
  finished: boolean;
}

export function createTypingSession(): TypingSession {
  return {
    startTime: Date.now(),
    totalKeys: 0,
    correctKeys: 0,
    wrongKeys: 0,
    stationsCompleted: 0,
    finished: false,
  };
}

export function recordKey(session: TypingSession, correct: boolean): TypingSession {
  return {
    ...session,
    totalKeys: session.totalKeys + 1,
    correctKeys: session.correctKeys + (correct ? 1 : 0),
    wrongKeys: session.wrongKeys + (correct ? 0 : 1),
  };
}

export function recordStation(session: TypingSession): TypingSession {
  return {
    ...session,
    stationsCompleted: session.stationsCompleted + 1,
  };
}

export function calculateStats(session: TypingSession): {
  wpm: number;
  accuracy: number;
  score: number;
} {
  const elapsedMin = (Date.now() - session.startTime) / 60000;
  if (elapsedMin <= 0 || session.totalKeys === 0) {
    return { wpm: 0, accuracy: 100, score: 0 };
  }

  // densyatyping: WPM = correctChars / (elapsed/60)  （按字符而非 /5 单词）
  // 国内打字站也常用「每分钟正确键数」；这里用 correctKeys 作为字符速度
  const wpm = Math.round(session.correctKeys / elapsedMin);
  const accuracy =
    session.totalKeys > 0
      ? (session.correctKeys / session.totalKeys) * 100
      : 100;
  const score = Math.round(wpm * (accuracy / 100) * (accuracy / 100));

  return {
    wpm,
    accuracy: Math.round(accuracy * 10) / 10,
    score,
  };
}

export function getElapsedSeconds(session: TypingSession): number {
  return Math.floor((Date.now() - session.startTime) / 1000);
}
