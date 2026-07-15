import assert from "node:assert/strict";
import test from "node:test";
import mapSceneManifest from "@/data/map-scene-manifest.json";
import {
  loadCityMapScene,
  peekCityMapScene,
  preloadCityMapScene,
} from "./map-scene-loader";
import type { CityMapScene } from "./types";

function testScene(cityPinyin: string): CityMapScene {
  return {
    cityPinyin,
    source: {
      provider: "OpenStreetMap",
      licenceUrl: "https://www.openstreetmap.org/copyright",
      fetchedAt: "2026-07-15T00:00:00Z",
    },
    water: ["M 0 0 L 1 1"],
    roads: ["M 1 0 L 0 1"],
    landmarks: [
      { id: "center", name: "中心", kind: "center", x: 0, y: 0 },
    ],
    lineSegments: { "1": ["M 0 0 L 1 1"] },
  };
}

test("loads only a known city, deduplicates requests, and caches failures", async () => {
  const originalFetch = globalThis.fetch;
  const requestedUrls: string[] = [];

  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    requestedUrls.push(url);
    if (url === mapSceneManifest.scenes.qingdao.url) {
      throw new TypeError("simulated offline request");
    }
    return new Response(JSON.stringify(testScene("shenzhen")), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  try {
    assert.equal(await loadCityMapScene("unknown-city"), undefined);
    assert.deepEqual(requestedUrls, []);

    const [loaded, preloaded] = await Promise.all([
      loadCityMapScene("shenzhen"),
      preloadCityMapScene("shenzhen"),
    ]);
    assert.equal(loaded?.cityPinyin, "shenzhen");
    assert.equal(preloaded, loaded);
    assert.equal(peekCityMapScene("shenzhen"), loaded);
    assert.deepEqual(requestedUrls, [mapSceneManifest.scenes.shenzhen.url]);

    assert.equal(await loadCityMapScene("qingdao"), undefined);
    assert.equal(await preloadCityMapScene("qingdao"), undefined);
    assert.deepEqual(requestedUrls, [
      mapSceneManifest.scenes.shenzhen.url,
      mapSceneManifest.scenes.qingdao.url,
    ]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
