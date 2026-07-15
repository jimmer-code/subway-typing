import mapSceneManifest from "@/data/map-scene-manifest.json";
import type { CityMapScene, MapLandmark } from "./types";

interface MapSceneManifestEntry {
  url: string;
  sha256: string;
  bytes: number;
  gzipBytes: number;
}

interface MapSceneManifest {
  version: number;
  scenes: Record<string, MapSceneManifestEntry>;
}

const manifest = mapSceneManifest as MapSceneManifest;
const sceneRequests = new Map<
  string,
  Promise<CityMapScene | undefined>
>();
const sceneResults = new Map<string, CityMapScene | undefined>();

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isLandmark(value: unknown): value is MapLandmark {
  if (!value || typeof value !== "object") return false;
  const landmark = value as Partial<MapLandmark>;
  return (
    typeof landmark.id === "string" &&
    typeof landmark.name === "string" &&
    typeof landmark.kind === "string" &&
    typeof landmark.x === "number" &&
    Number.isFinite(landmark.x) &&
    typeof landmark.y === "number" &&
    Number.isFinite(landmark.y)
  );
}

function isCityMapScene(
  value: unknown,
  expectedCity: string
): value is CityMapScene {
  if (!value || typeof value !== "object") return false;
  const scene = value as Partial<CityMapScene>;
  if (
    scene.cityPinyin !== expectedCity ||
    !scene.source ||
    typeof scene.source.provider !== "string" ||
    typeof scene.source.licenceUrl !== "string" ||
    typeof scene.source.fetchedAt !== "string" ||
    !isStringArray(scene.water) ||
    !isStringArray(scene.roads) ||
    !Array.isArray(scene.landmarks) ||
    !scene.landmarks.every(isLandmark) ||
    !scene.lineSegments ||
    typeof scene.lineSegments !== "object"
  ) {
    return false;
  }

  return Object.values(scene.lineSegments).every(isStringArray);
}

export function peekCityMapScene(
  cityPinyin: string
): CityMapScene | undefined {
  return sceneResults.get(cityPinyin);
}

export function loadCityMapScene(
  cityPinyin: string
): Promise<CityMapScene | undefined> {
  if (sceneResults.has(cityPinyin)) {
    return Promise.resolve(sceneResults.get(cityPinyin));
  }

  const pending = sceneRequests.get(cityPinyin);
  if (pending) return pending;

  const entry = manifest.scenes[cityPinyin];
  if (!entry) {
    sceneResults.set(cityPinyin, undefined);
    return Promise.resolve(undefined);
  }

  const request = (async () => {
    let scene: CityMapScene | undefined;
    try {
      const response = await fetch(entry.url, { cache: "force-cache" });
      if (response.ok) {
        const payload: unknown = await response.json();
        if (isCityMapScene(payload, cityPinyin)) scene = payload;
      }
    } catch {
      // The game intentionally falls back to embedded paths or straight lines.
    }
    sceneResults.set(cityPinyin, scene);
    sceneRequests.delete(cityPinyin);
    return scene;
  })();

  sceneRequests.set(cityPinyin, request);
  return request;
}

export function preloadCityMapScene(
  cityPinyin: string
): Promise<CityMapScene | undefined> {
  return loadCityMapScene(cityPinyin);
}
