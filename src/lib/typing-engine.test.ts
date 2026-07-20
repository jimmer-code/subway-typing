import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getAllCities, getCityData } from "./metro-data";
import {
  createMatchState,
  getStationReading,
  getStationTarget,
  handleBackspace,
  matchInput,
  matchHanziChunk,
  stripEnglishStationNameForInput,
  stripStationNameForInput,
} from "./typing-engine";
import type { Station } from "./types";
import { inputMethodIsAvailable } from "./input-method";

const site1: Station = {
  name: "一大会址·黄陂南路",
  pinyin: "yidahuizhihuangpinanlu",
  fullPinyin: "yi da hui zhi huang pi nan lu",
};

const hongKongSite: Station = {
  name: "坚尼地城",
  pinyin: "jiannidicheng",
  fullPinyin: "jian ni di cheng",
  jyutping: "ginneideising",
  fullJyutping: "gin1 nei4 dei6 sing4",
};

const londonSite: Station = {
  name: "King's Cross St. Pancras",
  pinyin: "kingscrossstpancras",
  fullPinyin: "King's Cross St. Pancras",
};

describe("station decorative punctuation input", () => {
  it("strips interpuncts, parentheses, and enumeration commas", () => {
    assert.equal(
      stripStationNameForInput("一大会址·黄陂南路"),
      "一大会址黄陂南路"
    );
    assert.equal(
      stripStationNameForInput("草场门·南艺·二师"),
      "草场门南艺二师"
    );
    assert.equal(
      stripStationNameForInput("西工程大·西科大（临潼校区）"),
      "西工程大西科大临潼校区"
    );
    assert.equal(
      stripStationNameForInput("机场西（T1、T2、T3）"),
      "机场西t1t2t3"
    );
    assert.equal(stripStationNameForInput("机场（T5）"), "机场t5");
    assert.equal(stripStationNameForInput("黄家湖（武科大）"), "黄家湖武科大");
  });

  it("hanzi targets do not require typing the middle dot", () => {
    const target = getStationTarget(site1, "hanzi", "xiaohe");
    assert.equal(target, "一大会址黄陂南路");
    assert.ok(!target.includes("·"));
  });

  it("keeps one required space between quanpin syllables", () => {
    const target = getStationTarget(site1, "quanpin", "xiaohe");
    assert.equal(target, "yi da hui zhi huang pi nan lu");
    assert.equal(
      getStationTarget(site1, "quanpin", "xiaohe", "compact"),
      "yidahuizhihuangpinanlu"
    );
  });

  it("uses tone-free Jyutping for input and keeps tones in the reading", () => {
    assert.equal(
      getStationTarget(hongKongSite, "jyutping", "xiaohe"),
      "ginneideising"
    );
    assert.equal(
      getStationReading(hongKongSite, "jyutping", "xiaohe"),
      "gin1 nei4 dei6 sing4"
    );
  });

  it("keeps required English word spaces without changing the station name", () => {
    assert.equal(
      stripEnglishStationNameForInput("King's Cross St. Pancras"),
      "kings cross st pancras"
    );
    assert.equal(
      getStationTarget(londonSite, "english", "xiaohe"),
      "kings cross st pancras"
    );
    assert.equal(
      getStationTarget(londonSite, "english", "xiaohe", "compact"),
      "kingscrossstpancras"
    );
    assert.equal(
      stripEnglishStationNameForInput("Harrow & Wealdstone"),
      "harrow wealdstone"
    );
    assert.equal(
      stripEnglishStationNameForInput("Harrow-on-the-Hill"),
      "harrow on the hill"
    );
    assert.equal(
      getStationReading(londonSite, "english", "xiaohe"),
      "King's Cross St. Pancras"
    );
  });

  it("requires, matches, and backspaces romanization spaces", () => {
    let state = createMatchState("bei jing");
    for (const char of "bei") state = matchInput(state, char);

    const missingSpace = matchInput(state, "j");
    assert.equal(missingSpace.typed, "bei");
    assert.equal(missingSpace.remaining, " jing");
    assert.equal(missingSpace.missCount, 1);

    state = matchInput(missingSpace, " ");
    assert.equal(state.typed, "bei ");
    assert.equal(state.remaining, "jing");

    state = handleBackspace(state);
    assert.equal(state.typed, "bei");
    assert.equal(state.remaining, " jing");
  });

  it("hanzi matching completes without typing ·", () => {
    const initial = createMatchState(
      getStationTarget(site1, "hanzi", "xiaohe"),
      true
    );
    const { state, correctCount, wrongCount } = matchHanziChunk(
      initial,
      "一大会址黄陂南路"
    );
    assert.equal(wrongCount, 0);
    assert.equal(correctCount, [..."一大会址黄陂南路"].length);
    assert.equal(state.isComplete, true);
    assert.equal(state.remaining, "");
  });

  it("ignores · if the user somehow pastes it", () => {
    const initial = createMatchState("一大会址黄陂南路", true);
    const { state, correctCount } = matchHanziChunk(
      initial,
      "一大会址·黄陂南路"
    );
    assert.equal(correctCount, [..."一大会址黄陂南路"].length);
    assert.equal(state.isComplete, true);
  });

  it("covers every real metro station with decorative punctuation", () => {
    const decorated: { city: string; name: string; target: string }[] = [];
    for (const { id, name: cityName } of getAllCities()) {
      if (!inputMethodIsAvailable(id, "hanzi")) continue;
      const data = getCityData(id);
      if (!data) continue;
      const seen = new Set<string>();
      for (const line of data.lines) {
        for (const station of line.stations) {
          if (seen.has(station.name)) continue;
          seen.add(station.name);
          if (!/[·•・（）()、]/.test(station.name)) continue;
          const target = getStationTarget(station, "hanzi", "xiaohe");
          decorated.push({ city: cityName, name: station.name, target });
          assert.ok(
            !/[·•・（）()、]/.test(target),
            `${cityName} ${station.name} still has decorative chars: ${target}`
          );
          assert.ok(
            /^[\u4e00-\u9fffa-z0-9]+$/.test(target),
            `${cityName} ${station.name} invalid target: ${target}`
          );
          const { state, wrongCount } = matchHanziChunk(
            createMatchState(target, true),
            target
          );
          assert.equal(wrongCount, 0, `${cityName} ${station.name}`);
          assert.equal(state.isComplete, true, `${cityName} ${station.name}`);
        }
      }
    }
    // 间隔号 + 括号类站应都覆盖到
    assert.ok(decorated.length >= 30, `expected many stations, got ${decorated.length}`);
  });
});
