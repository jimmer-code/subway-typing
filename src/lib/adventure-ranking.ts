import {
  getStationTarget,
  type RomanizedTargetFormat,
} from "./typing-engine";
import type { InputMethod, ShuangpinScheme, Station } from "./types";

export const ADVENTURE_MIN_TARGET_UNITS: Record<InputMethod, number> = {
  quanpin: 100,
  shuangpin: 60,
  hanzi: 30,
  jyutping: 100,
  english: 100,
};

export const ADVENTURE_REFERENCE_UNITS: Record<InputMethod, number> = {
  quanpin: 300,
  shuangpin: 180,
  hanzi: 80,
  jyutping: 300,
  english: 300,
};

export function countAdventureTargetUnits(
  stations: Station[],
  inputMethod: InputMethod,
  scheme: ShuangpinScheme,
  romanizedTargetFormat: RomanizedTargetFormat = "spaced"
): number {
  return stations.reduce(
    (total, station) =>
      total +
      [
        ...getStationTarget(station, inputMethod, scheme, romanizedTargetFormat),
      ].length,
    0
  );
}

export function adventureRouteIsRanked(
  targetUnits: number,
  inputMethod: InputMethod
): boolean {
  return targetUnits >= ADVENTURE_MIN_TARGET_UNITS[inputMethod];
}

export function calculateAdventureScore(input: {
  baseScore: number;
  elapsedMs: number;
  targetUnits: number;
  inputMethod: InputMethod;
}) {
  const durationFactor = Math.min(1, input.elapsedMs / 30_000);
  const routeFactor =
    0.75 +
    0.25 *
      Math.min(
        1,
        Math.sqrt(
          input.targetUnits / ADVENTURE_REFERENCE_UNITS[input.inputMethod]
        )
      );

  return {
    score: Math.round(input.baseScore * durationFactor * routeFactor),
    durationFactor,
    routeFactor,
  };
}
