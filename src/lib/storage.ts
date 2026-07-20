import type {
  UnlockedData,
  PlayResult,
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

export function getUnlockedData(): UnlockedData {
  if (typeof window === "undefined") {
    return {
      unlockedStations: [],
      unlockedLines: [],
      playHistory: [],
      bestScores: {},
    };
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        unlockedStations: [],
        unlockedLines: [],
        playHistory: [],
        bestScores: {},
      };
    }
    return JSON.parse(raw) as UnlockedData;
  } catch {
    return {
      unlockedStations: [],
      unlockedLines: [],
      playHistory: [],
      bestScores: {},
    };
  }
}

export function saveUnlockedData(data: UnlockedData): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  } catch {
    // ignore
  }
}

/** 线路通关键：city:lineId，如 shenzhen:1 */
export function clearedLineKey(city: string, lineId: string): string {
  return `${city}:${lineId}`;
}

export function unlockStation(
  stationName: string,
  lineId: string
): UnlockedData {
  const data = getUnlockedData();
  if (!data.unlockedStations.includes(stationName)) {
    data.unlockedStations.push(stationName);
  }
  // 兼容旧数据：也写入裸 lineId；新逻辑用 city:lineId
  if (lineId && !data.unlockedLines.includes(lineId)) {
    data.unlockedLines.push(lineId);
  }
  saveUnlockedData(data);
  return data;
}

/** 标记某城某线路已通关（环线/冒险打完整条线）→ 首页地图点亮官方色 */
export function clearLine(city: string, lineId: string): UnlockedData {
  const data = getUnlockedData();
  const key = clearedLineKey(city, lineId);
  if (!data.unlockedLines.includes(key)) {
    data.unlockedLines.push(key);
  }
  // 同时保留裸 id，方便旧 UI
  if (!data.unlockedLines.includes(lineId)) {
    data.unlockedLines.push(lineId);
  }
  saveUnlockedData(data);
  return data;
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

export function recordPlayResult(result: PlayResult): UnlockedData {
  const data = getUnlockedData();
  data.playHistory.push(result);

  const key = `${result.mode}:${result.lineId}`;
  if (!data.bestScores[key] || result.score > data.bestScores[key]) {
    data.bestScores[key] = result.score;
  }

  if (data.playHistory.length > 200) {
    data.playHistory = data.playHistory.slice(-200);
  }

  saveUnlockedData(data);
  return data;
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
