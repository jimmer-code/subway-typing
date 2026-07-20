import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CITY_ORDER, getCityData } from "./metro-data";

describe("Jinan metro data", () => {
  it("registers the playable Amap metro lines without the Yunba network", () => {
    const city = getCityData("jinan");

    assert.ok(city);
    assert.equal(city.city, "济南");
    assert.deepEqual(
      city.lines.map((line) => line.id),
      ["1", "2", "3", "4", "6", "8", "jiyang"]
    );
    assert.equal(city.lines.find((line) => line.id === "3")?.stations[0].name, "机场南");
    assert.equal(city.lines.find((line) => line.id === "jiyang")?.stations[0].name, "济南东站(济阳线)");
    assert.ok(CITY_ORDER.some((item) => item.id === "jinan"));
  });
});

describe("Shijiazhuang metro data", () => {
  it("registers the three open Amap metro lines", () => {
    const city = getCityData("shijiazhuang");

    assert.ok(city);
    assert.equal(city.city, "石家庄");
    assert.deepEqual(
      city.lines.map((line) => [line.id, line.stations.length]),
      [
        ["1", 26],
        ["2", 15],
        ["3", 22],
      ]
    );
    assert.equal(
      new Set(city.lines.flatMap((line) => line.stations.map((station) => station.name))).size,
      60
    );
    assert.ok(
      city.lines.some((line) =>
        line.stations.some((station) => station.name === "庄窠·铁道大学")
      )
    );
    assert.ok(CITY_ORDER.some((item) => item.id === "shijiazhuang"));
  });
});
