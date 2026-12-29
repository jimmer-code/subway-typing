import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CITY_ORDER, getCityData } from "./metro-data";
import { planTransferRoute } from "./transfer-route";
import type { CityData } from "./types";

function network(...routes: string[]): CityData {
  return {
    city: "测试",
    cityPinyin: "test",
    transfers: [],
    lines: routes.map((route, index) => ({
      id: String(index),
      name: route,
      nameEn: route,
      color: "#000",
      stations: [...route].map((name) => ({ name, pinyin: name, fullPinyin: name })),
    })),
  };
}

function route(city: CityData, from: string, to: string) {
  const result = planTransferRoute(city, from, to);
  assert.ok(result);
  return {
    stations: result.stations.map((station) => station.name),
    legs: result.legs.map(({ line, startIndex, endIndex }) => {
      assert.ok(city.lines.includes(line));
      return [line.id, startIndex, endIndex];
    }),
  };
}

describe("planTransferRoute", () => {
  it("shares the Shenzhen interchange index in both directions", () => {
    const city = getCityData("shenzhen")!;
    assert.deepEqual(route(city, "国贸", "晒布"), {
      stations: ["国贸", "老街", "晒布"],
      legs: [["1", 0, 1], ["3", 1, 2]],
    });
    assert.deepEqual(route(city, "晒布", "国贸"), {
      stations: ["晒布", "老街", "国贸"],
      legs: [["3", 0, 1], ["1", 1, 2]],
    });
  });

  it("distinguishes Hong Kong branches and honors platform offsets", () => {
    const city = getCityData("hongkong")!;
    assert.deepEqual(route(city, "羅湖", "落馬洲"), {
      stations: ["羅湖", "上水", "落馬洲"],
      legs: [["eal-lowu", 0, 1], ["eal-lokmachau", 1, 2]],
    });
    assert.deepEqual(route(city, "荔枝角", "南昌").stations, ["荔枝角", "美孚", "南昌"]);
  });

  it("uses all neighbors of the repeated Circle stop without joining the termini", () => {
    const city = getCityData("london")!;
    const junction = "Edgware Road (Circle Line)";
    const paddington = "Paddington (H&C Line)-Underground";
    assert.deepEqual(route(city, "Baker Street", paddington), {
      stations: ["Baker Street", junction, paddington],
      legs: [["circle", 0, 2]],
    });
    assert.deepEqual(route(city, junction, "Hammersmith (H&C Line)").stations[1], paddington);
  });

  it("skips consecutive duplicates in Taipei", () => {
    assert.deepEqual(route(getCityData("taipei")!, "竹圍", "淡水").stations, [
      "竹圍", "紅樹林", "淡水",
    ]);
  });

  it("prefers a longer direct ride even when another line reaches X first", () => {
    const city = network("AX", "ABCXD");
    assert.deepEqual(route(city, "A", "D"), {
      stations: [..."ABCXD"],
      legs: [["1", 0, 4]],
    });
  });

  it("minimizes hops after transfers and breaks ties consistently", () => {
    const city = network("ABCD", "DE", "AX", "XE", "AY", "YE");
    for (let i = 0; i < 3; i++) {
      assert.deepEqual(route(city, "A", "E"), {
        stations: [..."AXE"],
        legs: [["2", 0, 1], ["3", 1, 2]],
      });
    }
  });

  it("does not connect namesakes at different locations", () => {
    const city = network("AX", "XB");
    city.lines[0].stations[1].x = 1;
    city.lines[1].stations[0].x = 1000;
    assert.equal(planTransferRoute(city, "A", "B"), null);
  });

  it("plans a real interchange in every registered city", () => {
    for (const { id } of CITY_ORDER) {
      const city = getCityData(id)!;
      const from = city.lines[0].stations[0].name;
      const reachable = city.lines.some(line => {
        const result = planTransferRoute(city, from, line.stations.at(-1)!.name);
        return result && result.legs.length > 1;
      });
      assert.ok(reachable, id);
    }
  });

  it("rejects empty, unknown, identical and unreachable endpoints", () => {
    const city = network("AB", "CD");
    for (const [from, to] of [["", "A"], ["A", "Z"], ["Z", "A"], ["A", "A"], ["A", "D"]]) {
      assert.equal(planTransferRoute(city, from, to), null);
    }
    assert.equal(planTransferRoute(network(), "A", "B"), null);
  });
});
