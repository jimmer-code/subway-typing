import type { UnlockedData, PlayResult, GameMode } from "./types";

const STORAGE_KEY = "subway-typing:unlocked";
const THEME_KEY = "subway-typing:theme";
const SETTINGS_KEY = "subway-typing:settings";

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

export function unlockStation(
  stationName: string,
  lineId: string
): UnlockedData {
  const data = getUnlockedData();
  if (!data.unlockedStations.includes(stationName)) {
    data.unlockedStations.push(stationName);
  }
  if (!data.unlockedLines.includes(lineId)) {
    data.unlockedLines.push(lineId);
  }
  saveUnlockedData(data);
  return data;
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
  inputMethod: "quanpin" | "shuangpin";
  shuangpinScheme: string;
  soundEnabled: boolean;
  volume: number;
}

export function getSettings(): GameSettings {
  if (typeof window === "undefined") {
    return {
      inputMethod: "quanpin",
      shuangpinScheme: "xiaohe",
      soundEnabled: false,
      volume: 0,
    };
  }

  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      return {
        inputMethod: "quanpin",
        shuangpinScheme: "xiaohe",
        soundEnabled: false,
        volume: 0,
      };
    }
    return JSON.parse(raw) as GameSettings;
  } catch {
    return {
      inputMethod: "quanpin",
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
