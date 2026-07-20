import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getAllCities, getCityData } from "./metro-data";
import {
  buildDisplayTargetUnits,
  createMatchState,
  getStationDisplayTarget,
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

  it("keeps quanpin input compact but displays syllable spaces", () => {
    const target = getStationTarget(site1, "quanpin", "xiaohe");
    assert.equal(target, "yidahuizhihuangpinanlu");
    assert.equal(
      getStationDisplayTarget(site1, "quanpin", "xiaohe"),
      "yi da hui zhi huang pi nan lu"
    );
  });

  it("uses compact tone-free Jyutping input and spaced visual syllables", () => {
    assert.equal(
      getStationTarget(hongKongSite, "jyutping", "xiaohe"),
      "ginneideising"
    );
    assert.equal(
      getStationDisplayTarget(hongKongSite, "jyutping", "xiaohe"),
      "gin nei dei sing"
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

  it("requires, matches, and backspaces English word spaces", () => {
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

  it("maps visual-only Chinese spaces without consuming input indices", () => {
    const chineseUnits = buildDisplayTargetUnits(
      "jiannidicheng",
      "jian ni di cheng"
    );
    assert.deepEqual(
      chineseUnits.filter((unit) => unit.char === " "),
      [
        { char: " ", inputIndex: null, inputOffset: 4 },
        { char: " ", inputIndex: null, inputOffset: 6 },
        { char: " ", inputIndex: null, inputOffset: 8 },
      ]
    );
    assert.equal(
      chineseUnits
        .filter((unit) => unit.inputIndex != null)
        .map((unit) => unit.char)
        .join(""),
      "jiannidicheng"
    );

    const englishUnits = buildDisplayTargetUnits(
      "harrow wealdstone",
      "harrow wealdstone"
    );
    assert.deepEqual(englishUnits[6], {
      char: " ",
      inputIndex: 6,
      inputOffset: 6,
    });
  });

  it("keeps shuangpin input compact while displaying syllable gaps", () => {
    const target = getStationTarget(site1, "shuangpin", "xiaohe");
    const display = getStationDisplayTarget(site1, "shuangpin", "xiaohe");
    assert.ok(display.includes(" "));
    assert.equal(display.replaceAll(" ", ""), target);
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
