export interface Station {
  name: string;
  pinyin: string;
  fullPinyin: string;
  x?: number;
  y?: number;
}

export interface MetroLine {
  id: string;
  name: string;
  nameEn: string;
  color: string;
  stations: Station[];
  segments?: string[];
}

export interface MapLandmark {
  id: string;
  name: string;
  kind: string;
  x: number;
  y: number;
}

export interface CityMapScene {
  cityPinyin: string;
  source: {
    provider: string;
    licenceUrl: string;
    fetchedAt: string;
  };
  water: string[];
  roads: string[];
  landmarks: MapLandmark[];
  lineSegments: Record<string, string[]>;
}

export interface TransferInfo {
  station: string;
  lines: string[];
}

export interface CityData {
  city: string;
  cityPinyin: string;
  lines: MetroLine[];
  transfers: TransferInfo[];
}

/** quanpin=全拼字母 · shuangpin=双拼键 · hanzi=站名汉字（系统输入法） */
export type InputMethod = "quanpin" | "shuangpin" | "hanzi";
export type ShuangpinScheme =
  | "xiaohe"
  | "ziranma"
  | "sogou"
  | "microsoft"
  | "pinyinjiajia"
  | "abc";

export type GameMode =
  | "adventure"
  | "loop"
  | "random"
  | "section"
  | "fullline";

export type Theme = "day" | "night";

export interface GameStats {
  wpm: number;
  accuracy: number;
  score: number;
  totalChars: number;
  correctChars: number;
  wrongChars: number;
  startTime: number;
  stationCount: number;
}

export interface PlayResult {
  mode: GameMode;
  lineId: string;
  stationsCompleted: number;
  totalStations: number;
  wpm: number;
  accuracy: number;
  score: number;
  timestamp: number;
}

export interface UnlockedData {
  unlockedStations: string[];
  unlockedLines: string[];
  playHistory: PlayResult[];
  bestScores: Record<string, number>;
}
