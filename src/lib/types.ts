export interface Station {
  name: string;
  pinyin: string;
  fullPinyin: string;
  /** Tone-free Jyutping input target; currently present on Hong Kong stations. */
  jyutping?: string;
  /** LSHK Jyutping with syllable spaces and tone numbers for display/correction. */
  fullJyutping?: string;
  x?: number;
  y?: number;
}

export interface MetroLine {
  id: string;
  /** Compact passenger-facing route badge when the stable ID is verbose. */
  shortName?: string;
  /** Official source line ID shared by multiple playable branch paths. */
  sourceLineId?: string;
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

/** Jyutping is Hong Kong-only; English is London-only. */
export type InputMethod =
  | "quanpin"
  | "shuangpin"
  | "hanzi"
  | "jyutping"
  | "english";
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

export interface PracticeStats {
  bestWpm: number;
  bestAccuracy: number;
  completions: number;
  stations: number;
}

export interface PlayResult {
  city?: string;
  practice?: "transfer" | "drill";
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
  version: 2;
  cities: Record<string, PracticeStats>;
  lines: Record<string, PracticeStats>;
  unlockedStations: string[];
  unlockedLines: string[];
  playHistory: PlayResult[];
  bestScores: Record<string, number>;
}
