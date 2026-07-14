import type { ShuangpinScheme } from "./types";

export interface ShuangpinMap {
  [key: string]: string;
}

/** 键 → 声母（小鹤系） */
const xiaoheSheng: ShuangpinMap = {
  q: "q", w: "w", e: "e", r: "r", t: "t",
  y: "y", u: "sh", i: "ch", o: "o", p: "p",
  a: "a", s: "s", d: "d", f: "f", g: "g",
  h: "h", j: "j", k: "k", l: "l",
  z: "z", x: "x", c: "c", v: "zh", b: "b",
  n: "n", m: "m",
};

/**
 * 键 → 韵母（小鹤）
 * 注意：部分键有多韵母，反向映射时按最长匹配单独处理
 */
const xiaoheYun: ShuangpinMap = {
  q: "iu", w: "ia", e: "e", r: "uan", t: "ue",
  y: "uai", u: "u", i: "i", o: "uo", p: "un",
  a: "a", s: "ong", d: "iang", f: "en", g: "eng",
  h: "ang", j: "an", k: "ao", l: "ai",
  z: "ei", x: "ie", c: "iao", v: "ui", b: "ou",
  n: "in", m: "ian",
};

/** 小鹤：韵母 → 键（含同键多韵） */
const xiaoheYunReverse: Record<string, string> = {
  iu: "q",
  ia: "w", ua: "w",
  e: "e",
  uan: "r", er: "r",
  ue: "t", ve: "t", üe: "t",
  uai: "y", ing: "y",
  u: "u",
  i: "i",
  uo: "o", o: "o",
  un: "p", ün: "p", vn: "p",
  a: "a",
  ong: "s", iong: "s",
  iang: "d", uang: "d",
  en: "f",
  eng: "g",
  ang: "h",
  an: "j",
  ao: "k",
  ai: "l",
  ei: "z",
  ie: "x",
  iao: "c",
  ui: "v", ü: "v", v: "v",
  ou: "b",
  in: "n",
  ian: "m",
};

/** 小鹤：零声母音节 → 双键 */
const xiaoheZeroInitial: Record<string, string> = {
  a: "aa", ai: "al", an: "aj", ang: "ah", ao: "ak",
  e: "ee", ei: "ez", en: "ef", eng: "eg", er: "er",
  o: "oo", ou: "ob",
  // 实际小鹤零声母也常写作 oo/ou 等
};

const schemeMaps: Record<
  ShuangpinScheme,
  { sheng: ShuangpinMap; yun: ShuangpinMap; yunRev: Record<string, string>; zero: Record<string, string> }
> = {
  // 当前以小鹤为主；其它方案暂共用小鹤表（后续可补）
  xiaohe: {
    sheng: xiaoheSheng,
    yun: xiaoheYun,
    yunRev: xiaoheYunReverse,
    zero: xiaoheZeroInitial,
  },
  ziranma: {
    sheng: xiaoheSheng,
    yun: xiaoheYun,
    yunRev: xiaoheYunReverse,
    zero: xiaoheZeroInitial,
  },
  sogou: {
    sheng: xiaoheSheng,
    yun: xiaoheYun,
    yunRev: xiaoheYunReverse,
    zero: xiaoheZeroInitial,
  },
  microsoft: {
    sheng: xiaoheSheng,
    yun: xiaoheYun,
    yunRev: xiaoheYunReverse,
    zero: xiaoheZeroInitial,
  },
  pinyinjiajia: {
    sheng: xiaoheSheng,
    yun: xiaoheYun,
    yunRev: xiaoheYunReverse,
    zero: xiaoheZeroInitial,
  },
  abc: {
    sheng: xiaoheSheng,
    yun: xiaoheYun,
    yunRev: xiaoheYunReverse,
    zero: xiaoheZeroInitial,
  },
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
  "zh", "ch", "sh",
  "b", "p", "m", "f", "d", "t", "n", "l",
  "g", "k", "h", "j", "q", "x",
  "r", "z", "c", "s", "y", "w",
];

/** 拆分无空格音节：如 jichangdong → [ji, chang, dong] */
export function splitSyllables(pinyin: string): string[] {
  // 优先用 fullPinyin 空格；否则贪心拆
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
      // 最长韵母优先
      const finals = Object.keys(xiaoheYunReverse).sort((a, b) => b.length - a.length);
      for (const fin of finals) {
        if (after.startsWith(fin)) {
          syllables.push(init + fin);
          remaining = after.slice(fin.length);
          matched = true;
          break;
        }
      }
      if (matched) break;
      // 单韵母 i/u/v/a/e/o
      if (after.length === 0) {
        syllables.push(init);
        remaining = "";
        matched = true;
        break;
      }
    }
    if (!matched) {
      // 零声母
      const finals = Object.keys(xiaoheYunReverse).sort((a, b) => b.length - a.length);
      for (const fin of finals) {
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

function reverseSheng(shengPin: string, sheng: ShuangpinMap): string {
  for (const [key, val] of Object.entries(sheng)) {
    if (val === shengPin) return key;
  }
  // 单字母声母 key===val
  if (shengPin.length === 1) return shengPin;
  return shengPin[0] ?? "";
}

/**
 * 单个全拼音节 → 双拼两键（或零声母特殊）
 * 例：chang → ih (i=ch, h=ang)；ji → ji；dong → ds
 */
export function syllableToShuangpin(
  syllable: string,
  scheme: ShuangpinScheme = "xiaohe"
): string {
  const { sheng, yunRev, zero } = schemeMaps[scheme];
  const syl = syllable.toLowerCase().replace(/[^a-züv]/g, "").replace("ü", "v");

  if (zero[syl]) return zero[syl];

  // 拆声母
  let initial = "";
  let final = syl;
  for (const init of INITIALS_ORDER) {
    if (syl.startsWith(init) && syl.length > init.length) {
      initial = init;
      final = syl.slice(init.length);
      break;
    }
  }

  // y/w 当声母时韵母可能需要归一（小鹤 y+ing→yy 等）
  if (!initial) {
    // 纯韵母
    if (zero[syl]) return zero[syl];
    const yKey = yunRev[syl];
    if (yKey) {
      // 零声母回退：双写韵母键或 oo 风格
      return yKey + yKey;
    }
    return syl.slice(0, 2).padEnd(2, syl[0] ?? "a");
  }

  const sKey = reverseSheng(initial, sheng);
  let yKey = yunRev[final];

  // 小鹤特殊：ing → y, ua → w 等已在表中
  if (!yKey) {
    // 兜底：取韵母首字母
    yKey = final[0] ?? "a";
  }

  // 单韵母 o：声母+o 时 o 键既是声也是韵；小鹤 bo=bo
  return sKey + yKey;
}

/** 全拼（无空格或空格分音节）→ 双拼键序列（用户实际要敲的） */
export function quanpinToShuangpin(
  pinyin: string,
  scheme: ShuangpinScheme = "xiaohe"
): string {
  // fullPinyin "ji chang dong" 更准
  const parts = pinyin.includes(" ")
    ? pinyin.toLowerCase().split(/\s+/).filter(Boolean)
    : splitSyllables(pinyin);
  return parts.map((s) => syllableToShuangpin(s, scheme)).join("");
}

/** 旧 API：双拼键序列 → 全拼（保留兼容） */
export function shuangpinToQuanpin(
  input: string,
  scheme: ShuangpinScheme
): string {
  const { sheng, yun } = schemeMaps[scheme];
  const result: string[] = [];

  for (let i = 0; i < input.length; i += 2) {
    const s = input[i];
    const y = input[i + 1];

    if (y === undefined) {
      result.push(sheng[s] ?? s);
      break;
    }

    const shengPin = sheng[s] ?? s;
    const yunPin = yun[y] ?? y;

    if (shengPin === "o" && yunPin === "uo") {
      result.push("o");
    } else if (shengPin && yunPin) {
      // 零声母键 aa 等
      if (s === y && (shengPin === yunPin || sheng[s] === yun[y])) {
        // 可能是零声母双写
        const zeroHit = Object.entries(schemeMaps[scheme].zero).find(
          ([, keys]) => keys === s + y
        );
        if (zeroHit) {
          result.push(zeroHit[0]);
          continue;
        }
      }
      // w 键 ia/ua：声母为 u 时用 ua? 小鹤 shuangpin 表 w→ia；声母 u(sh)+w 不常见
      let fin = yunPin;
      if (y === "w" && (shengPin === "k" || shengPin === "g" || shengPin === "h")) {
        fin = "ua";
      }
      if (y === "d" && (shengPin === "k" || shengPin === "g" || shengPin === "h")) {
        fin = "uang";
      }
      if (y === "s" && shengPin === "j") {
        fin = "iong";
      }
      result.push(shengPin + fin);
    }
  }

  return result.join("");
}
