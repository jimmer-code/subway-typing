import type { InputMethod, ShuangpinScheme, Station } from "./types";
import { quanpinToShuangpin, syllableToShuangpin } from "./shuangpin";

/**
 * 打字匹配状态 —— 对齐 densyatyping 罗马字引擎：
 * - 正确键：追加到 accepted
 * - 错误键：不写入 accepted，只闪 miss，且同一位置只计一次 miss
 * - 不需要退格才能继续
 * 汉字模式：target 为站名汉字，IME 上屏后按字匹配
 */
export interface MatchState {
  /** 用户需要敲的完整目标串（全拼/粤拼/双拼键/汉字） */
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

/**
 * 站名装饰符号（间隔号、括号、顿号等）几乎无法稳定输入。
 * 显示名仍保留原文；输入目标串去掉这些符号，只保留汉字 / 数字 / 字母。
 * 覆盖全库类似站：一大会址·黄陂南路、草场门·南艺·二师、机场西（T1、T2、T3）等。
 */
const STATION_NAME_SKIP_CHARS_RE =
  /[·•・‧∙⋅．.、，,；;：:！!？?（）()\[\]【】「」『』〈〉《》—–\-_/／\\|~～\s]/g;

export function stripStationNameForInput(name: string): string {
  // 去掉装饰符；拉丁字母统一小写（机场 T5 → t5，避免大小写卡死）
  return name.replace(STATION_NAME_SKIP_CHARS_RE, "").replace(/[A-Z]/g, (c) => c.toLowerCase());
}

function normalizeRomanizedWords(value: string): string {
  const words = value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .match(/[a-z0-9]+/g);
  return words?.join(" ") ?? "";
}

/**
 * London targets keep a single space between words while ignoring case,
 * accents and passenger-facing punctuation. Apostrophes and periods stay
 * inside the surrounding word rather than creating artificial word breaks.
 */
export function stripEnglishStationNameForInput(name: string): string {
  return normalizeRomanizedWords(name.replace(/['’‘`´.]/g, ""));
}

/** 根据输入方式生成站点目标串 */
export function getStationTarget(
  station: Station,
  method: InputMethod,
  scheme: ShuangpinScheme
): string {
  if (method === "hanzi") {
    // 一大会址·黄陂南路 → 一大会址黄陂南路
    // 西工程大·西科大（临潼校区） → 西工程大西科大临潼校区
    return stripStationNameForInput(station.name);
  }
  if (method === "shuangpin") {
    // 优先用带空格的 fullPinyin 拆音节，双拼更准
    const source = station.fullPinyin || station.pinyin;
    return quanpinToShuangpin(source, scheme);
  }
  if (method === "jyutping") {
    return (station.jyutping ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");
  }
  if (method === "english") {
    return stripEnglishStationNameForInput(station.name);
  }
  return station.pinyin.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/**
 * 站牌副标题：全拼显示拼音；粤拼显示带声调的标准注音；
 * 双拼显示「音节双拼码」（空格分音节）；汉字模式显示拼音作注音
 */
export function getStationReading(
  station: Station,
  method: InputMethod,
  scheme: ShuangpinScheme
): string {
  if (method === "shuangpin") {
    const source = (station.fullPinyin || station.pinyin).trim();
    if (!source) return "";
    const parts = source.includes(" ")
      ? source.toLowerCase().split(/\s+/).filter(Boolean)
      : [source.toLowerCase()];
    return parts
      .map((s) => {
        if (/^\d+$/.test(s)) return s;
        if (s === "guaan") return syllableToShuangpin("guan", scheme);
        return syllableToShuangpin(s, scheme);
      })
      .join(" ");
  }
  if (method === "jyutping") {
    return station.fullJyutping || station.jyutping || "";
  }
  if (method === "english") {
    return station.name;
  }
  return station.fullPinyin || station.pinyin;
}

/**
 * 游戏输入行的视觉目标。中文罗马字按音节留空格，但空格不属于输入目标；
 * 伦敦英文的单词空格既显示，也必须实际输入。
 */
export function getStationDisplayTarget(
  station: Station,
  method: InputMethod,
  scheme: ShuangpinScheme
): string {
  const inputTarget = getStationTarget(station, method, scheme);
  if (method === "english" || method === "hanzi") return inputTarget;

  let displayTarget = inputTarget;
  if (method === "quanpin") {
    displayTarget = normalizeRomanizedWords(
      station.fullPinyin || station.pinyin
    );
  } else if (method === "jyutping") {
    const source = station.fullJyutping || station.jyutping || "";
    displayTarget = source
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .map((syllable) => syllable.replace(/[1-6]$/, ""))
      .join(" ");
  } else if (method === "shuangpin") {
    displayTarget = getStationReading(station, method, scheme);
  }

  return displayTarget.replaceAll(" ", "") === inputTarget
    ? displayTarget
    : inputTarget;
}

export interface DisplayTargetUnit {
  char: string;
  /** null 表示只用于视觉分音节、不消耗按键的空格 */
  inputIndex: number | null;
  /** 渲染到此处之前已经对应了多少个实际输入字符 */
  inputOffset: number;
}

/** 将视觉分音节串映射回紧凑输入串；不一致时安全回退为原始输入目标。 */
export function buildDisplayTargetUnits(
  inputTarget: string,
  displayTarget: string
): DisplayTargetUnit[] {
  const inputChars = [...inputTarget];
  const units: DisplayTargetUnit[] = [];
  let inputIndex = 0;

  for (const char of displayTarget) {
    if (char === " " && inputChars[inputIndex] !== " ") {
      units.push({ char, inputIndex: null, inputOffset: inputIndex });
      continue;
    }
    if (char !== inputChars[inputIndex]) {
      return inputChars.map((inputChar, index) => ({
        char: inputChar,
        inputIndex: index,
        inputOffset: index,
      }));
    }
    units.push({ char, inputIndex, inputOffset: inputIndex });
    inputIndex += 1;
  }

  if (inputIndex !== inputChars.length) {
    return inputChars.map((char, index) => ({
      char,
      inputIndex: index,
      inputOffset: index,
    }));
  }
  return units;
}

export function createMatchState(target: string, asHanzi = false): MatchState {
  // 汉字模式保留原文（间隔号已在 getStationTarget 去掉）；字母模式统一小写（分号保留）
  const t = asHanzi
    ? stripStationNameForInput(target)
    : target.replace(/[A-Z]/g, (c) => c.toLowerCase());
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
 * 支持：a-z / 数字 / 空格（英文）/ 分号（双拼）/ 汉字（汉字模式）
 */
function normalizeInputChar(char: string): string {
  const keyRaw = [...char][0] ?? "";
  if (!keyRaw) return "";
  // 全角数字 ０-９ → 0-9
  const fw = "０１２３４５６７８９".indexOf(keyRaw);
  if (fw >= 0) return String(fw);
  if (keyRaw === " ") return " ";
  if (keyRaw === "；") return ";";
  if (/[\u4e00-\u9fff]/.test(keyRaw)) return keyRaw;
  if (/[0-9;]/.test(keyRaw)) return keyRaw;
  if (keyRaw.length === 1) return keyRaw.toLowerCase();
  return "";
}

export function matchInput(state: MatchState, char: string): MatchState {
  if (state.isComplete) return state;
  if (!char || char.length === 0) return state;

  const key = normalizeInputChar(char);
  const isHanzi = /[\u4e00-\u9fff]/.test(key);

  if (!key) return state;
  if (!isHanzi && !/^[a-z;0-9 ]$/.test(key)) return state;

  const expected = [...state.remaining][0] ?? "";
  if (!expected) return state;

  if (key !== expected) {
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

  const typedArr = [...state.typed, key];
  const targetArr = [...state.target];
  const newTyped = typedArr.join("");
  const remaining = targetArr.slice(typedArr.length).join("");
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

/** 若下一待敲字符是间隔号等不可打符号，自动跳过（兼容旧局/脏数据） */
function skipUntypeableRemaining(state: MatchState): MatchState {
  let typed = state.typed;
  let remaining = state.remaining;
  let changed = false;
  while (remaining.length > 0) {
    const next = [...remaining][0] ?? "";
    if (!STATION_NAME_SKIP_CHARS_RE.test(next)) break;
    typed += next;
    remaining = [...remaining].slice(1).join("");
    changed = true;
  }
  if (!changed) return state;
  return {
    ...state,
    typed,
    remaining,
    isComplete: remaining.length === 0,
    missFlash: false,
    missAlreadyCountedHere: false,
  };
}

/** 汉字模式：一次上屏可能多个字/数字，按序消费 */
export function matchHanziChunk(state: MatchState, chunk: string): {
  state: MatchState;
  correctCount: number;
  wrongCount: number;
  missedIndices: number[];
} {
  let s = skipUntypeableRemaining(state);
  let correctCount = 0;
  const missedIndices: number[] = [];
  for (const ch of chunk) {
    const norm = normalizeInputChar(ch);
    // 汉字 / 数字 / 字母（机场 T5）；间隔号括号等装饰符忽略
    if (!norm || !/[\u4e00-\u9fffa-z0-9]/.test(norm)) continue;
    if (s.isComplete) break;
    s = skipUntypeableRemaining(s);
    if (s.isComplete) break;
    const before = s.typed.length;
    s = matchInput(s, norm);
    if (s.typed.length > before) correctCount++;
    else missedIndices.push(before);
    s = skipUntypeableRemaining(s);
  }
  return { state: s, correctCount, wrongCount: missedIndices.length, missedIndices };
}

/**
 * 退格语义（配合「错键不写入 typed」）：
 *
 * 用户打错后习惯按删除。若删除仍回退已正确字符，会变成：
 *   删掉前一个正确键 → 再输入「本该纠正的字母」→ 实际在打更早的位置 → 连环 miss。
 *
 * 规则：
 * 1. 当前正处于 miss 红闪 / 本格已计过 miss：只清 miss 状态，不删任何正确输入
 * 2. 无 miss 时：才撤销上一个正确字符（主动重打）
 * 3. typed 为空：只清 miss 标志
 */
export function handleBackspace(state: MatchState): MatchState {
  // ★ 打错后的删除：当作「取消红闪 / 继续当前格」，不是删前一个正确字母
  if (state.missFlash || state.missAlreadyCountedHere) {
    return {
      ...state,
      missFlash: false,
      missAlreadyCountedHere: false,
    };
  }

  const typedArr = [...state.typed];
  if (typedArr.length === 0) {
    return { ...state, missFlash: false, missAlreadyCountedHere: false };
  }

  typedArr.pop();
  const newTyped = typedArr.join("");
  const remaining = [...state.target].slice(typedArr.length).join("");
  return {
    target: state.target,
    typed: newTyped,
    remaining,
    isComplete: false,
    missFlash: false,
    missCount: state.missCount,
    missAlreadyCountedHere: false,
  };
}

export interface TypingSession {
  startTime: number;
  /** 结算冻结时刻；有值后 calculateStats 不再随墙钟漂移 */
  endTime: number | null;
  totalKeys: number;
  correctKeys: number;
  wrongKeys: number;
  stationsCompleted: number;
  finished: boolean;
}

export function createTypingSession(startTime: number = Date.now()): TypingSession {
  return {
    startTime,
    endTime: null,
    totalKeys: 0,
    correctKeys: 0,
    wrongKeys: 0,
    stationsCompleted: 0,
    finished: false,
  };
}

export function finishSession(
  session: TypingSession,
  atMs: number = Date.now()
): TypingSession {
  if (session.finished && session.endTime != null) return session;
  return {
    ...session,
    finished: true,
    endTime: atMs,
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

/**
 * densyatyping 评分（已逆向确认）:
 *   wpm      = correctRomajiChars / (elapsedSeconds / 60)   // 字符/分钟，不除以 5
 *   accuracy = correctRomajiChars / totalKeystrokes         // 0–1
 *   score    = wpm * accuracy²
 *
 * 注意：英文打字常见 WPM = (chars/5)/min，与 densya 差约 5 倍；本游戏对齐 densya。
 */
export function calculateStats(
  session: TypingSession,
  nowMs: number = Date.now()
): {
  wpm: number;
  accuracy: number;
  score: number;
} {
  const end = session.endTime ?? nowMs;
  const elapsedSeconds = (end - session.startTime) / 1000;
  if (elapsedSeconds <= 0 || session.totalKeys === 0) {
    return { wpm: 0, accuracy: 100, score: 0 };
  }

  const wpmRaw = session.correctKeys / (elapsedSeconds / 60);
  const accuracy01 =
    session.totalKeys > 0 ? session.correctKeys / session.totalKeys : 1;
  const scoreRaw = wpmRaw * accuracy01 * accuracy01;

  return {
    wpm: Math.round(wpmRaw),
    accuracy: Math.round(accuracy01 * 1000) / 10, // 一位小数，百分比
    score: Math.round(scoreRaw),
  };
}

export function getElapsedSeconds(session: TypingSession): number {
  const end = session.endTime ?? Date.now();
  return Math.floor((end - session.startTime) / 1000);
}
