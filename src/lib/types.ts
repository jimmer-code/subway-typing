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

/** jyutping is a tone-free Hong Kong-only Cantonese target. */
export type InputMethod = "quanpin" | "shuangpin" | "hanzi" | "jyutping";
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
