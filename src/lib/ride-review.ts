import { splitSyllables } from "./shuangpin";
import { getStationTarget } from "./typing-engine";
import type { InputMethod, ShuangpinScheme, Station } from "./types";

export interface StationSample {
  station: Station;
  elapsedMs: number;
  correctKeys: number;
  /** 每次计错时的目标字符下标，退格后同一位置可以再次计错。 */
  misses: number[];
  completed: boolean;
}

const DRILL_LIMIT = 5;
const SLOW_RATIO = 0.7;

function soundLabels(station: Station, method: InputMethod, target: string) {
  if (method === "english" || method === "hanzi") return [];

  const cantonese = method === "jyutping";
  const syllables = cantonese
    ? (station.fullJyutping ?? "").trim().toLowerCase().split(/\s+/).map(s => s.replace(/[1-6]$/, ""))
    : splitSyllables(station.fullPinyin || station.pinyin);
  if (method !== "shuangpin" && syllables.join("") !== target) return [];

  const initials = cantonese
    ? /^(ng|gw|kw|[bpmfdtnlgkhwzcsj])(?=.)/
    : /^(zh|ch|sh|[bpmfdtnlgkhjqxrzcswy])(?=.)/;
  const labels: string[] = [];
  for (const syllable of syllables) {
    // 航站楼编号和台北 101 等在双拼下也原样输入。
    if (/\d/.test(syllable)) {
      labels.push(...Array(syllable.length).fill(""));
      continue;
    }
    const initial = syllable.match(initials)?.[0] ?? "";
    const final = syllable === "guaan" ? "uan" : syllable.slice(initial.length);
    const initialLabel = "声母 " + initial;
    const finalLabel = "韵母 " + final;
    if (method === "shuangpin") {
      labels.push(initial ? initialLabel : "零声母", finalLabel);
    } else {
      for (let i = 0; i < syllable.length; i++) {
        labels.push(i < initial.length ? initialLabel : finalLabel);
      }
    }
  }
  return labels.length === target.length ? labels : [];
}

function increment(counts: Map<string, number>, label: string) {
  counts.set(label, (counts.get(label) ?? 0) + 1);
}

function rankedCounts(counts: Map<string, number>) {
  return Array.from(counts, ([label, count]) => ({ label, count }))
    .sort((a, b) => b.count - a.count);
}

function medianSpeed(speeds: number[]) {
  const valid = speeds.filter(speed => speed > 0).sort((a, b) => a - b);
  if (valid.length < 3) return 0;
  const middle = Math.floor(valid.length / 2);
  return valid.length % 2 ? valid[middle] : (valid[middle - 1] + valid[middle]) / 2;
}

export function buildRideReview(
  samples: StationSample[],
  method: InputMethod,
  scheme: ShuangpinScheme
) {
  const completed = samples.filter(sample => sample.completed);
  const rates = completed.map(({ elapsedMs, correctKeys }) =>
    elapsedMs > 0 ? correctKeys * 60000 / elapsedMs : 0
  );
  const median = medianSpeed(rates);
  let fastest = -1;
  let slowest = -1;
  const speeds = completed.map(({ station }, index) => {
    const rate = rates[index];
    if (fastest === -1 || rate > rates[fastest]) fastest = index;
    if (slowest === -1 || rate < rates[slowest]) slowest = index;
    return { station, wpm: Math.round(rate), slow: rate > 0 && rate <= median * SLOW_RATIO };
  });

  const keys = new Map<string, number>();
  const sounds = new Map<string, number>();
  const errors = new Map<string, number>();
  const candidates = new Map<string, Station>();
  const slowestRates = new Map<string, number>();
  for (const { station, misses } of samples) {
    if (!misses.length) continue;
    const target = getStationTarget(station, method, scheme);
    const chars = [...target];
    const labels = soundLabels(station, method, target);
    for (const index of misses) {
      const key = chars[index];
      if (!key) continue;
      increment(keys, key === " " ? "空格" : key);
      if (labels[index]) increment(sounds, labels[index]);
      increment(errors, station.name);
      candidates.set(station.name, station);
    }
  }
  speeds.forEach(({ station, slow }, index) => {
    if (!slow) return;
    candidates.set(station.name, station);
    slowestRates.set(station.name, Math.min(slowestRates.get(station.name) ?? median, rates[index]));
  });

  // 环线同站累计错键，次数相同时优先练习降速最明显的站。
  const drills = [...candidates.values()].sort((a, b) =>
    (errors.get(b.name) ?? 0) - (errors.get(a.name) ?? 0) ||
    (slowestRates.get(a.name) ?? median) - (slowestRates.get(b.name) ?? median)
  ).slice(0, DRILL_LIMIT);

  return {
    speeds,
    fastest,
    slowest,
    weakKeys: rankedCounts(keys),
    weakSounds: rankedCounts(sounds),
    errorStations: rankedCounts(errors),
    drills,
  };
}
