import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CITY_ORDER, getCityData, searchStations } from "./metro-data";
import {
  INPUT_METHODS,
  inputMethodIsAvailable,
  inputMethodsForCity,
  normalizeInputMethodForCity,
  preferredInputMethodForCitySelection,
} from "./input-method";

describe("Hong Kong metro data", () => {
  it("registers Amap MTR routes first and keeps branch paths separate", () => {
    const city = getCityData("hongkong");

    assert.ok(city);
    assert.equal(city.city, "香港");
    assert.equal(CITY_ORDER[0]?.id, "hongkong");
    assert.deepEqual(
      city.lines.map((line) => line.id),
      [
        "drl",
        "eal-lokmachau",
        "eal-lowu",
        "tcl",
        "isl",
        "ktl",
        "ael",
        "tkl-lohas",
        "tkl-polam",
        "sil",
        "tml",
        "twl",
      ]
    );
    assert.equal(
      new Set(
        city.lines.flatMap((line) =>
          line.stations.map((station) => station.name)
        )
      ).size,
      97
    );

    const stations = new Map(
      city.lines.flatMap((line) =>
        line.stations.map((station) => [station.name, station] as const)
      )
    );
    assert.equal(stations.size, 97);
    for (const station of stations.values()) {
      assert.match(station.fullJyutping ?? "", /^[a-z]+[1-6](?: [a-z]+[1-6])*$/);
      assert.match(station.jyutping ?? "", /^[a-z]+$/);
      assert.equal(
        station.jyutping,
        station.fullJyutping?.replace(/[1-6\s]/g, "")
      );
    }
    assert.equal(stations.get("粉嶺")?.fullJyutping, "fan2 leng5");
    assert.equal(stations.get("鰂魚涌")?.jyutping, "zakjyucung");
    assert.equal(stations.get("錦上路")?.fullJyutping, "gam2 soeng6 lou6");
    assert.equal(stations.get("柯士甸")?.fullJyutping, "o1 si6 din1");
    assert.equal(stations.get("車公廟")?.fullJyutping, "ce1 gung1 miu2");
    assert.equal(
      searchStations("hongkong", "ginneideising")[0]?.station.name,
      "堅尼地城"
    );
  });

  it("offers Jyutping only in Hong Kong and safely normalizes other cities", () => {
    assert.equal(inputMethodIsAvailable("hongkong", "jyutping"), true);
    assert.equal(inputMethodIsAvailable("shenzhen", "jyutping"), false);
    assert.ok(inputMethodsForCity("hongkong").includes("jyutping"));
    assert.ok(!inputMethodsForCity("shenzhen").includes("jyutping"));
    assert.equal(
      normalizeInputMethodForCity("shenzhen", "jyutping"),
      "quanpin"
    );
    assert.equal(
      preferredInputMethodForCitySelection("hongkong", "quanpin"),
      "jyutping"
    );
    assert.equal(
      preferredInputMethodForCitySelection("shenzhen", "hanzi"),
      "hanzi"
    );
    assert.equal(inputMethodIsAvailable("all", "jyutping"), true);
    assert.equal(inputMethodIsAvailable("all", "english"), true);
    assert.deepEqual([...inputMethodsForCity("all")], [...INPUT_METHODS]);
    assert.equal(normalizeInputMethodForCity("all", "jyutping"), "jyutping");
  });
});

describe("London Underground data", () => {
  it("registers London third with TfL branch paths and English input", () => {
    const city = getCityData("london");

    assert.ok(city);
    assert.equal(city.city, "伦敦");
    assert.equal(CITY_ORDER[2]?.id, "london");
    assert.equal(city.lines.length, 33);
    assert.equal(
      new Set(
        city.lines.flatMap((line) =>
          line.stations.map((station) => station.name)
        )
      ).size,
      272
    );
    assert.equal(
      city.lines.find((line) => line.id === "waterloo-city")?.stations.length,
      2
    );
    assert.equal(
      searchStations("london", "kingscross")[0]?.station.name,
      "King's Cross St. Pancras"
    );
  });

  it("offers English only in London and selects it by default", () => {
    assert.deepEqual(inputMethodsForCity("london"), ["english"]);
    assert.equal(inputMethodIsAvailable("london", "english"), true);
    assert.equal(inputMethodIsAvailable("shenzhen", "english"), false);
    assert.equal(normalizeInputMethodForCity("london", "hanzi"), "english");
    assert.equal(
      preferredInputMethodForCitySelection("london", "jyutping"),
      "english"
    );
    assert.equal(
      preferredInputMethodForCitySelection("shenzhen", "english"),
      "quanpin"
    );
  });
});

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

describe("Fuzhou metro data", () => {
  it("registers the six open Amap route systems including Binhai Express", () => {
    const city = getCityData("fuzhou");

    assert.ok(city);
    assert.equal(city.city, "福州");
    assert.deepEqual(
      city.lines.map((line) => [line.id, line.stations.length]),
      [
        ["1", 25],
        ["2", 22],
        ["4", 23],
        ["5", 20],
        ["6", 16],
        ["f1", 13],
      ]
    );
    assert.equal(
      new Set(
        city.lines.flatMap((line) =>
          line.stations.map((station) => station.name)
        )
      ).size,
      105
    );
    assert.equal(
      city.lines.find((line) => line.id === "f1")?.name,
      "滨海快线"
    );
    assert.equal(
      city.lines.find((line) => line.id === "f1")?.shortName,
      "F1"
    );
    assert.equal(
      city.lines.find((line) => line.id === "f1")?.stations.at(-1)?.name,
      "文岭"
    );
    assert.equal(
      searchStations("fuzhou", "binhaizhongyang")[0]?.station.name,
      "滨海中央商务区"
    );
    assert.ok(CITY_ORDER.some((item) => item.id === "fuzhou"));
  });
});

describe("Taipei metro data", () => {
  it("registers the ten open Amap route systems including Airport MRT and branches", () => {
    const city = getCityData("taipei");

    assert.ok(city);
    assert.equal(city.city, "台北");
    assert.deepEqual(
      city.lines.map((line) => [line.id, line.stations.length]),
      [
        ["airport", 22],
        ["y", 14],
        ["bl", 23],
        ["r", 28],
        ["g", 19],
        ["br", 24],
        ["g-xiaobitan", 2],
        ["r-xinbeitou", 2],
        ["o-huilong", 21],
        ["o-luzhou", 17],
      ]
    );
    assert.equal(
      new Set(
        city.lines.flatMap((line) =>
          line.stations.map((station) => station.name)
        )
      ).size,
      137
    );
    assert.equal(
      city.lines.find((line) => line.id === "bl")?.name,
      "板南線"
    );
    assert.equal(
      city.lines.find((line) => line.id === "bl")?.shortName,
      "BL"
    );
    assert.equal(
      city.lines.find((line) => line.id === "br")?.shortName,
      "BR"
    );
    assert.equal(
      city.lines.find((line) => line.id === "r")?.shortName,
      "R"
    );
    assert.equal(
      city.lines.find((line) => line.id === "g")?.shortName,
      "G"
    );
    assert.equal(
      city.lines.find((line) => line.id === "airport")?.shortName,
      "A"
    );
    assert.equal(
      searchStations("taipei", "taibei101")[0]?.station.name,
      "台北101/世貿"
    );
    assert.equal(CITY_ORDER[1]?.id, "taipei");
    assert.ok(CITY_ORDER.some((item) => item.id === "taipei"));
  });
});
