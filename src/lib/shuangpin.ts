import type { ShuangpinScheme } from "./types";

/**
 * 双拼方案表 — 数据源：BlueSky-07/Shuang（api.ihint.me/shuang）+ Rime flypy
 * 结构：
 *   sheng: 全拼声母 → 键
 *   yun:   全拼韵母 → 键（或首选键；多选取第一个）
 *   zero:  零声母音节 → 双键
 */

export interface SchemeDetail {
  sheng: Record<string, string>;
  yun: Record<string, string>;
  zero: Record<string, string>;
}

function pickKey(v: string | string[]): string {
  return Array.isArray(v) ? v[0] : v;
}

/** 通用：单字母声母 + 三双声母 */
const shengBase = {
  b: "b",
  c: "c",
  d: "d",
  f: "f",
  g: "g",
  h: "h",
  j: "j",
  k: "k",
  l: "l",
  m: "m",
  n: "n",
  p: "p",
  q: "q",
  r: "r",
  s: "s",
  t: "t",
  w: "w",
  x: "x",
  y: "y",
  z: "z",
} as const;

/** 小鹤：zh=v ch=i sh=u */
const xiaohe: SchemeDetail = {
  sheng: { ...shengBase, zh: "v", ch: "i", sh: "u" },
  yun: {
    a: "a",
    ai: "d",
    an: "j",
    ang: "h",
    ao: "c",
    e: "e",
    ei: "w",
    en: "f",
    eng: "g",
    er: "r",
    i: "i",
    ia: "x",
    ian: "m",
    iang: "l",
    iao: "n",
    ie: "p",
    in: "b",
    ing: "k",
    iong: "s",
    iu: "q",
    o: "o",
    ong: "s",
    ou: "z",
    u: "u",
    ua: "x",
    uai: "k",
    uan: "r",
    uang: "l",
    ue: "t",
    ui: "v",
    un: "y",
    uo: "o",
    v: "v",
    ve: "t",
    // ü 系列归一
    ü: "v",
    üe: "t",
    ün: "y",
    üan: "r",
  },
  // 小鹤零声母：单字母韵母双写；双字母保持全拼；三字母首字母+韵母键
  zero: {
    a: "aa",
    ai: "ai",
    an: "an",
    ang: "ah",
    ao: "ao",
    e: "ee",
    ei: "ei",
    en: "en",
    eng: "eg",
    er: "er",
    o: "oo",
    ou: "ou",
  },
};

/** 自然码 */
const ziranma: SchemeDetail = {
  sheng: { ...shengBase, zh: "v", ch: "i", sh: "u" },
  yun: {
    a: "a",
    ai: "l",
    an: "j",
    ang: "h",
    ao: "k",
    e: "e",
    ei: "z",
    en: "f",
    eng: "g",
    er: "r",
    i: "i",
    ia: "w",
    ian: "m",
    iang: "d",
    iao: "c",
    ie: "x",
    in: "n",
    ing: "y",
    iong: "s",
    iu: "q",
    o: "o",
    ong: "s",
    ou: "b",
    u: "u",
    ua: "w",
    uai: "y",
    uan: "r",
    uang: "d",
    ue: "t",
    ui: "v",
    un: "p",
    uo: "o",
    v: "v",
    ve: "t",
    ü: "v",
    üe: "t",
    ün: "p",
    üan: "r",
  },
  zero: {
    a: "aa",
    ai: "ai",
    an: "an",
    ang: "ah",
    ao: "ao",
    e: "ee",
    ei: "ei",
    en: "en",
    eng: "eg",
    er: "er",
    o: "oo",
    ou: "ou",
  },
};

/** 搜狗双拼（ing 在 ;，零声母 o+韵母键；ü 在 y） */
const sogou: SchemeDetail = {
  sheng: { ...shengBase, zh: "v", ch: "i", sh: "u" },
  yun: {
    a: "a",
    ai: "l",
    an: "j",
    ang: "h",
    ao: "k",
    e: "e",
    ei: "z",
    en: "f",
    eng: "g",
    er: "r",
    i: "i",
    ia: "w",
    ian: "m",
    iang: "d",
    iao: "c",
    ie: "x",
    in: "n",
    ing: ";",
    iong: "s",
    iu: "q",
    o: "o",
    ong: "s",
    ou: "b",
    u: "u",
    ua: "w",
    uai: "y",
    uan: "r",
    uang: "d",
    ue: "t",
    ui: "v",
    un: "p",
    uo: "o",
    v: "y",
    ve: "t",
    ü: "y",
    üe: "t",
    ün: "p",
    üan: "r",
  },
  zero: {
    a: "oa",
    ai: "ol",
    an: "oj",
    ang: "oh",
    ao: "ok",
    e: "oe",
    ei: "oz",
    en: "of",
    eng: "og",
    er: "or",
    o: "oo",
    ou: "ob",
  },
};

/** 微软双拼（与搜狗极近；ue 首选 t，ve 在 v） */
const microsoft: SchemeDetail = {
  sheng: { ...shengBase, zh: "v", ch: "i", sh: "u" },
  yun: {
    a: "a",
    ai: "l",
    an: "j",
    ang: "h",
    ao: "k",
    e: "e",
    ei: "z",
    en: "f",
    eng: "g",
    er: "r",
    i: "i",
    ia: "w",
    ian: "m",
    iang: "d",
    iao: "c",
    ie: "x",
    in: "n",
    ing: ";",
    iong: "s",
    iu: "q",
    o: "o",
    ong: "s",
    ou: "b",
    u: "u",
    ua: "w",
    uai: "y",
    uan: "r",
    uang: "d",
    ue: "t",
    ui: "v",
    un: "p",
    uo: "o",
    v: "y",
    ve: "v",
    ü: "y",
    üe: "v",
    ün: "p",
    üan: "r",
  },
  zero: {
    a: "oa",
    ai: "ol",
    an: "oj",
    ang: "oh",
    ao: "ok",
    e: "oe",
    ei: "oz",
    en: "of",
    eng: "og",
    er: "or",
    o: "oo",
    ou: "ob",
  },
};

/** 拼音加加：zh=v ch=u sh=i */
const pinyinjiajia: SchemeDetail = {
  sheng: { ...shengBase, zh: "v", ch: "u", sh: "i" },
  yun: {
    a: "a",
    ai: "s",
    an: "f",
    ang: "g",
    ao: "d",
    e: "e",
    ei: "w",
    en: "r",
    eng: "t",
    er: "q",
    i: "i",
    ia: "b",
    ian: "j",
    iang: "h",
    iao: "k",
    ie: "m",
    in: "l",
    ing: "q",
    iong: "y",
    iu: "n",
    o: "o",
    ong: "y",
    ou: "p",
    u: "u",
    ua: "b",
    uai: "x",
    uan: "c",
    uang: "h",
    ue: "x",
    ui: "v",
    un: "z",
    uo: "o",
    v: "v",
    ve: "x",
    ü: "v",
    üe: "x",
    ün: "z",
    üan: "c",
  },
  zero: {
    a: "aa",
    ai: "as",
    an: "af",
    ang: "ag",
    ao: "ad",
    e: "ee",
    ei: "ew",
    en: "er",
    eng: "et",
    er: "eq",
    o: "oo",
    ou: "op",
  },
};

/** 智能ABC：zh=a ch=e sh=v；零声母 o+韵母键 */
const abc: SchemeDetail = {
  sheng: { ...shengBase, zh: "a", ch: "e", sh: "v" },
  yun: {
    a: "a",
    ai: "l",
    an: "j",
    ang: "h",
    ao: "k",
    e: "e",
    ei: "q",
    en: "f",
    eng: "g",
    er: "r",
    i: "i",
    ia: "d",
    ian: "w",
    iang: "t",
    iao: "z",
    ie: "x",
    in: "c",
    ing: "y",
    iong: "s",
    iu: "r",
    o: "o",
    ong: "s",
    ou: "b",
    u: "u",
    ua: "d",
    uai: "c",
    uan: "p",
    uang: "t",
    ue: "m",
    ui: "m",
    un: "n",
    uo: "o",
    v: "v",
    ve: "m",
    ü: "v",
    üe: "m",
    ün: "n",
    üan: "p",
  },
  zero: {
    a: "oa",
    ai: "ol",
    an: "oj",
    ang: "oh",
    ao: "ok",
    e: "oe",
    ei: "oq",
    en: "of",
    eng: "og",
    er: "or",
    o: "oo",
    ou: "ob",
  },
};

const schemeMaps: Record<ShuangpinScheme, SchemeDetail> = {
  xiaohe,
  ziranma,
  sogou,
  microsoft,
  pinyinjiajia,
  abc,
};

export const schemeNames: Record<ShuangpinScheme, string> = {
  xiaohe: "小鹤双拼",
  ziranma: "自然码",
  sogou: "搜狗双拼",
  microsoft: "微软双拼",
  pinyinjiajia: "拼音加加",
  abc: "智能ABC",
};

export function getShuangpinMaps(scheme: ShuangpinScheme) {
  return schemeMaps[scheme];
}

const INITIALS_ORDER = [
  "zh",
  "ch",
  "sh",
  "b",
  "p",
  "m",
  "f",
  "d",
  "t",
  "n",
  "l",
  "g",
  "k",
  "h",
  "j",
  "q",
  "x",
  "r",
  "z",
  "c",
  "s",
  "y",
  "w",
];

/** 所有方案韵母并集，用于无空格全拼贪心拆分 */
const ALL_FINALS = Array.from(
  new Set(Object.values(schemeMaps).flatMap((s) => Object.keys(s.yun)))
).sort((a, b) => b.length - a.length);

function normalizeSyllable(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-züv]/g, "")
    .replace(/ü/g, "v")
    .replace(/u:/g, "v");
}

/** 拆分无空格音节：如 jichangdong → [ji, chang, dong] */
export function splitSyllables(pinyin: string): string[] {
  const cleaned = pinyin.toLowerCase().trim();
  if (cleaned.includes(" ")) {
    return cleaned.split(/\s+/).filter(Boolean);
  }
  const syllables: string[] = [];
  let remaining = cleaned.replace(/[^a-z]/g, "");
  while (remaining.length > 0) {
    let matched = false;
    for (const init of INITIALS_ORDER) {
      if (!remaining.startsWith(init)) continue;
      const after = remaining.slice(init.length);
      for (const fin of ALL_FINALS) {
        if (after.startsWith(fin)) {
          syllables.push(init + fin);
          remaining = after.slice(fin.length);
          matched = true;
          break;
        }
      }
      if (matched) break;
      if (after.length === 0) {
        syllables.push(init);
        remaining = "";
        matched = true;
        break;
      }
    }
    if (!matched) {
      for (const fin of ALL_FINALS) {
        if (remaining.startsWith(fin)) {
          syllables.push(fin);
          remaining = remaining.slice(fin.length);
          matched = true;
          break;
        }
      }
    }
    if (!matched) {
      syllables.push(remaining[0]);
      remaining = remaining.slice(1);
    }
  }
  return syllables;
}

function splitInitialFinal(syl: string): { initial: string; final: string } {
  const s = normalizeSyllable(syl);
  for (const init of INITIALS_ORDER) {
    if (s.startsWith(init) && s.length > init.length) {
      return { initial: init, final: s.slice(init.length) };
    }
  }
  return { initial: "", final: s };
}

/**
 * 全拼韵母归一：处理 ü / ve / ue 等写法
 * 输入已把 ü→v
 */
function normalizeFinal(final: string, initial: string): string {
  let f = final;
  // j/q/x/y 后 u 实际是 ü，但全拼常写作 u；双拼 ü 键另算
  // 这里只处理明确的 v/ve/vn/van
  if (f === "ue") {
    // jue/que/xue → üe；但 due/tue/nue/lue 也是 üe 在现代汉语
    f = "ve";
  }
  if (f === "u" && ["j", "q", "x", "y"].includes(initial)) {
    // ju qu xu yu：全拼 u 对应 ü，小鹤/自然码韵母键仍是 u（ju=ju）
    // 保持 u，不改成 v
  }
  if (f === "un" && ["j", "q", "x", "y"].includes(initial)) {
    // jun 等：全拼 un，对应 ün；多数方案 un/ün 同键
  }
  if (f === "uan" && ["j", "q", "x", "y"].includes(initial)) {
    // juan → üan，同 uan 键
  }
  return f;
}

/**
 * 单个全拼音节 → 双拼两键
 * 例（小鹤）：chang → ih；ji → ji；dong → ds；ying → yk
 */
export function syllableToShuangpin(
  syllable: string,
  scheme: ShuangpinScheme = "xiaohe"
): string {
  const maps = schemeMaps[scheme];
  const raw = syllable.toLowerCase().trim();
  const syl = normalizeSyllable(raw);

  // 零声母：用原始/归一后的整音节查 zero 表
  if (maps.zero[syl]) return maps.zero[syl];
  // ang 等 zero 表用 ang，normalize 后仍是 ang
  if (maps.zero[raw.replace(/[^a-z]/g, "")]) {
    return maps.zero[raw.replace(/[^a-z]/g, "")];
  }

  const { initial, final: fin0 } = splitInitialFinal(syl);
  if (!initial) {
    // 纯韵母兜底
    if (maps.zero[fin0]) return maps.zero[fin0];
    const yKey = maps.yun[fin0];
    if (yKey) return yKey + yKey;
    return (fin0 + fin0).slice(0, 2).padEnd(2, "a");
  }

  const final = normalizeFinal(fin0, initial);
  const sKey = maps.sheng[initial] ?? initial[0] ?? "a";

  let yKey = maps.yun[final];
  // ve/ue 互通
  if (!yKey && final === "ve") yKey = maps.yun.ue ?? maps.yun.ve;
  if (!yKey && final === "ue") yKey = maps.yun.ve ?? maps.yun.ue;
  // v / ü
  if (!yKey && (final === "v" || final === "ü")) {
    yKey = maps.yun.v ?? maps.yun.ü ?? "v";
  }
  if (!yKey) {
    yKey = final[0] ?? "a";
  }

  return sKey + pickKey(yKey);
}

/** 全拼（空格分音节或连写）→ 双拼键序列；数字原样保留（虹桥2号…） */
export function quanpinToShuangpin(
  pinyin: string,
  scheme: ShuangpinScheme = "xiaohe"
): string {
  const parts = pinyin.includes(" ")
    ? pinyin.toLowerCase().split(/\s+/).filter(Boolean)
    : splitSyllables(pinyin);
  return parts
    .map((s) => {
      if (/^(?:\d+|[a-z]\d+)$/.test(s)) return s;
      // 地铁罗马字特例：管庄 Guaanzhuang 多一个 a，双拼仍按 guan
      if (s === "guaan") return syllableToShuangpin("guan", scheme);
      return syllableToShuangpin(s, scheme);
    })
    .join("");
}

/** 键 → 声母（用于反向展示，兼容旧 API） */
function keyToSheng(key: string, sheng: Record<string, string>): string {
  for (const [init, k] of Object.entries(sheng)) {
    if (k === key) return init;
  }
  return key;
}

/** 双拼键序列 → 全拼（简化反向，兼容） */
export function shuangpinToQuanpin(
  input: string,
  scheme: ShuangpinScheme
): string {
  const maps = schemeMaps[scheme];
  // 建 键→韵母（多韵取最长常用；仅用于展示）
  const yunByKey: Record<string, string> = {};
  for (const [fin, key] of Object.entries(maps.yun)) {
    const k = pickKey(key);
    // 优先保留更「基础」的韵母（长度短的后写覆盖长的不理想，取首次）
    if (!yunByKey[k]) yunByKey[k] = fin;
  }

  const result: string[] = [];
  for (let i = 0; i < input.length; i += 2) {
    const s = input[i];
    const y = input[i + 1];
    if (y === undefined) {
      result.push(keyToSheng(s, maps.sheng));
      break;
    }
    const pair = s + y;
    const zeroHit = Object.entries(maps.zero).find(([, keys]) => keys === pair);
    if (zeroHit) {
      result.push(zeroHit[0]);
      continue;
    }
    const shengPin = keyToSheng(s, maps.sheng);
    const yunPin = yunByKey[y] ?? y;
    result.push(shengPin + yunPin);
  }
  return result.join("");
}
