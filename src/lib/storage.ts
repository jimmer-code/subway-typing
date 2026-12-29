import type {
  UnlockedData,
  PlayResult,
  PracticeStats,
  GameMode,
  InputMethod,
} from "./types";
import { INPUT_METHODS } from "./input-method";

const STORAGE_KEY = "subway-typing:unlocked";
const THEME_KEY = "subway-typing:theme";
const SETTINGS_KEY = "subway-typing:settings";
const CITY_KEY = "subway-typing:city";

export function getSelectedCity(): string {
  if (typeof window === "undefined") return "hongkong";
  try {
    const c = localStorage.getItem(CITY_KEY);
    if (
      c &&
      [
        "hongkong",
        "taipei",
        "fuzhou",
        "london",
        "shenzhen",
        "beijing",
        "shanghai",
        "guangzhou",
        "chengdu",
        "xian",
        "chongqing",
        "nanjing",
        "hangzhou",
        "changsha",
        "qingdao",
        "wuhan",
        "jinan",
        "shijiazhuang",
      ].includes(c)
    ) {
      return c;
    }
  } catch {
    // ignore
  }
  return "hongkong";
}

export function setSelectedCity(city: string): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(CITY_KEY, city);
  } catch {
    // ignore
  }
}

function updateStats(previous: PracticeStats | undefined, result: PlayResult): PracticeStats {
  return {
    bestWpm: Math.max(previous?.bestWpm ?? 0, result.wpm),
    bestAccuracy: Math.max(previous?.bestAccuracy ?? 0, result.accuracy),
    completions: (previous?.completions ?? 0) + 1,
    stations: (previous?.stations ?? 0) + result.stationsCompleted,
  };
}

function addToProfile(data: UnlockedData, result: PlayResult) {
  // Legacy bare line IDs are ambiguous across cities.
  if (!result.city || !result.stationsCompleted) return;
  data.cities[result.city] = updateStats(data.cities[result.city], result);
  if (!result.lineId || result.practice) return;
  const key = clearedLineKey(result.city, result.lineId);
  data.lines[key] = updateStats(data.lines[key], result);
}

export function getUnlockedData(): UnlockedData {
  const data: UnlockedData = {
    version: 2, cities: {}, lines: {},
    unlockedStations: [], unlockedLines: [], playHistory: [], bestScores: {},
  };
  if (typeof window === "undefined") return data;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return data;
    const saved = JSON.parse(raw) as Partial<UnlockedData>;
    if (Array.isArray(saved.unlockedStations)) {
      data.unlockedStations = saved.unlockedStations.filter(name => typeof name === "string");
    }
    if (Array.isArray(saved.unlockedLines)) {
      data.unlockedLines = saved.unlockedLines.filter(id => typeof id === "string");
    }
    if (Array.isArray(saved.playHistory)) {
      data.playHistory = saved.playHistory.filter(play =>
        play && Number.isFinite(play.wpm) && Number.isFinite(play.accuracy) &&
        Number.isFinite(play.stationsCompleted)
      );
    }
    data.bestScores = { ...saved.bestScores };
    if (saved.version === 2) {
      data.cities = { ...saved.cities };
      data.lines = { ...saved.lines };
    } else {
      for (const play of data.playHistory) addToProfile(data, play);
    }
  } catch {
    // Storage may be disabled or contain an incomplete record.
  }
  return data;
}

export function clearPracticeRecords(): boolean {
  try {
    localStorage.removeItem(STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export function saveUnlockedData(data: UnlockedData): boolean {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    return true;
  } catch {
    return false;
  }
}

/** 线路通关键：city:lineId，如 shenzhen:1 */
export function clearedLineKey(city: string, lineId: string): string {
  return `${city}:${lineId}`;
}

/** 当前城市已点亮的线路 id 列表 */
export function getClearedLineIds(city: string): string[] {
  const data = getUnlockedData();
  const prefix = `${city}:`;
  const ids = new Set<string>();
  for (const k of data.unlockedLines) {
    if (k.startsWith(prefix)) {
      ids.add(k.slice(prefix.length));
    }
  }
  return [...ids];
}

export function isLineCleared(city: string, lineId: string): boolean {
  const data = getUnlockedData();
  return data.unlockedLines.includes(clearedLineKey(city, lineId));
}

export interface PersonalRecord {
  scope: "线路" | "城市";
  wpmGain: number;
  accuracyGain: number;
}

export function recordPlayResult(
  result: PlayResult & { city: string },
  stationNames: string[],
  fullLine: boolean
): PersonalRecord | null {
  const data = getUnlockedData();
  const key = clearedLineKey(result.city, result.lineId);
  const previousLine = data.lines[key];
  const previousCity = data.cities[result.city];
  addToProfile(data, result);
  data.playHistory = [...data.playHistory.slice(-199), result];

  if (result.mode === "adventure" && !result.practice) {
    data.unlockedStations = [...new Set([...data.unlockedStations, ...stationNames])];
  }
  if (result.lineId && result.stationsCompleted && !result.practice) {
    const scoreKey = `${result.mode}:${key}`;
    data.bestScores[scoreKey] = Math.max(data.bestScores[scoreKey] ?? 0, result.score);
    const unlocked = new Set(data.unlockedLines);
    if (result.mode === "adventure") unlocked.add(result.lineId);
    if (fullLine) {
      unlocked.add(result.lineId);
      unlocked.add(key);
    }
    data.unlockedLines = [...unlocked];
  }

  if (!saveUnlockedData(data) || !result.stationsCompleted) return null;
  const previous = previousLine ?? previousCity;
  if (!previous) return null;
  const wpmGain = result.wpm - previous.bestWpm;
  const accuracyGain = Math.round((result.accuracy - previous.bestAccuracy) * 10) / 10;
  if (wpmGain <= 0 && accuracyGain <= 0) return null;
  return {
    scope: previousLine ? "线路" : "城市",
    wpmGain: Math.max(0, wpmGain),
    accuracyGain: Math.max(0, accuracyGain),
  };
}

export function getTheme(): "day" | "night" {
  if (typeof window === "undefined") return "day";
  try {
    const t = localStorage.getItem(THEME_KEY);
    return t === "night" ? "night" : "day";
  } catch {
    return "day";
  }
}

export function setTheme(theme: "day" | "night"): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(THEME_KEY, theme);
    document.documentElement.dataset.theme = theme;
  } catch {
    // ignore
  }
}

export interface GameSettings {
  inputMethod: InputMethod;
  shuangpinScheme: string;
  soundEnabled: boolean;
  volume: number;
}

export function getSettings(): GameSettings {
  if (typeof window === "undefined") {
    return {
      inputMethod: "jyutping",
      shuangpinScheme: "xiaohe",
      soundEnabled: false,
      volume: 0,
    };
  }

  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      return {
        inputMethod: "jyutping",
        shuangpinScheme: "xiaohe",
        soundEnabled: false,
        volume: 0,
      };
    }
    const parsed = JSON.parse(raw) as GameSettings;
    const method = parsed.inputMethod;
    if (!INPUT_METHODS.includes(method)) {
      parsed.inputMethod = "jyutping";
    }
    return parsed;
  } catch {
    return {
      inputMethod: "jyutping",
      shuangpinScheme: "xiaohe",
      soundEnabled: false,
      volume: 0,
    };
  }
}

export function saveSettings(settings: GameSettings): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    // ignore
  }
}

export function getStatsSummary() {
  const data = getUnlockedData();
  return {
    totalPlays: data.playHistory.length,
    unlockedCount: data.unlockedStations.length,
    bestWpm: Math.max(
      0,
      ...data.playHistory.map((p) => p.wpm)
    ),
    avgWpm:
      data.playHistory.length > 0
        ? Math.round(
            data.playHistory.reduce((s, p) => s + p.wpm, 0) /
              data.playHistory.length
          )
        : 0,
  };
}

export function getModeStats(mode: GameMode) {
  const data = getUnlockedData();
  const modePlays = data.playHistory.filter((p) => p.mode === mode);
  return {
    count: modePlays.length,
    bestScore: Math.max(0, ...modePlays.map((p) => p.score)),
    bestWpm: Math.max(0, ...modePlays.map((p) => p.wpm)),
  };
}
