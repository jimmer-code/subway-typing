import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getCityData } from "./metro-data";
import { buildRideReview, type StationSample } from "./ride-review";
import { createMatchState, matchHanziChunk } from "./typing-engine";
import type { ShuangpinScheme, Station } from "./types";

function station(city: string, name: string) {
  const found = getCityData(city)?.lines.flatMap(line => line.stations)
    .find(stop => stop.name === name);
  assert.ok(found, name);
  return found;
}

function sample(stop: Station, overrides: Partial<StationSample> = {}): StationSample {
  return {
    station: stop,
    elapsedMs: 3000,
    correctKeys: 6,
    completed: true,
    misses: [],
    ...overrides,
  };
}

const apple = station("beijing", "苹果园");
const oldTown = station("beijing", "古城");
const guanzhuang = station("beijing", "管庄");

describe("buildRideReview", () => {
  it("空局无极值、诊断或专项", () => {
    assert.deepEqual(buildRideReview([], "quanpin", "xiaohe"), {
      speeds: [], fastest: -1, slowest: -1, weakKeys: [], weakSounds: [],
      errorStations: [], drills: [],
    });
  });

  it("限时未完站仍诊断重复错键，全拼按紧凑目标定位双字母声母", () => {
    const review = buildRideReview([
      sample(guanzhuang, { completed: false, misses: [5, 6, 6, 4, 7] }),
    ], "quanpin", "xiaohe");
    assert.deepEqual(review.speeds, []);
    assert.equal(review.fastest, -1);
    assert.equal(review.slowest, -1);
    assert.deepEqual(review.weakKeys[0], { label: "h", count: 2 });
    assert.deepEqual(review.weakSounds, [
      { label: "声母 zh", count: 3 },
      { label: "韵母 uan", count: 1 },
      { label: "韵母 uang", count: 1 },
    ]);
    assert.deepEqual(review.errorStations, [{ label: "管庄", count: 5 }]);
    assert.deepEqual(review.drills, [guanzhuang]);
  });

  it("按正确键数和耗时计算完站速度，以完站顺序定位极值和明显慢站", () => {
    const review = buildRideReview([
      sample(apple, { correctKeys: 11, elapsedMs: 5100 }),
      sample(oldTown, { elapsedMs: 6000 }),
      sample(guanzhuang, { correctKeys: 11, elapsedMs: 4400 }),
      sample(apple, { completed: false, elapsedMs: 100 }),
    ], "quanpin", "xiaohe");
    assert.deepEqual(review.speeds, [
      { station: apple, wpm: 129, slow: false },
      { station: oldTown, wpm: 60, slow: true },
      { station: guanzhuang, wpm: 150, slow: false },
    ]);
    assert.equal(review.fastest, 2);
    assert.equal(review.slowest, 1);
    assert.deepEqual(review.drills, [oldTown]);
  });

  it("短局、零耗时或轻微波动时不推荐慢站", () => {
    for (const durations of [[1000, 8000], [0, 3000, 3000], [3000, 3000, 4000]]) {
      const review = buildRideReview(
        durations.map(elapsedMs => sample(oldTown, { elapsedMs })), "quanpin", "xiaohe"
      );
      assert.deepEqual(review.drills, []);
      assert.ok(review.speeds.every(speed => Number.isFinite(speed.wpm) && !speed.slow));
    }
  });

  it("环线同名站合并，先按累计错误再按慢速排序，最多五站", () => {
    const stops = getCityData("beijing")!.lines[0].stations;
    const review = buildRideReview([
      ...stops.slice(0, 6).map((stop, index) =>
        sample(stop, { misses: [0], elapsedMs: index === 3 ? 6000 : 3000 })
      ),
      sample({ ...stops[5] }, { misses: [1], completed: false }),
    ], "quanpin", "xiaohe");
    assert.deepEqual(review.errorStations[0], { label: stops[5].name, count: 2 });
    assert.deepEqual(review.drills, [stops[5], stops[3], stops[0], stops[1], stops[2]]);
  });

  const ingKeys: Record<ShuangpinScheme, string> = {
    xiaohe: "k", ziranma: "y", sogou: ";", microsoft: ";", pinyinjiajia: "q", abc: "y",
  };
  for (const scheme of Object.keys(ingKeys) as ShuangpinScheme[]) {
    it(`双拼 ${scheme} 按方案统计目标键，按原音节标注声韵母`, () => {
      const review = buildRideReview([
        sample(apple, { misses: [1, 1] }),
        sample(guanzhuang, { misses: [2, 3] }),
      ], "shuangpin", scheme);
      assert.deepEqual(review.weakKeys[0], { label: ingKeys[scheme], count: 2 });
      assert.deepEqual(review.weakSounds, [
        { label: "韵母 ing", count: 2 },
        { label: "声母 zh", count: 1 },
        { label: "韵母 uang", count: 1 },
      ]);
    });
  }

  it("双拼跨过数字并区分零声母", () => {
    const review = buildRideReview([
      sample(station("taipei", "台北101/世貿"), { misses: [5, 7] }),
      sample(station("hongkong", "欣澳"), { misses: [2, 3] }),
    ], "shuangpin", "abc");
    assert.deepEqual(review.weakKeys[0], { label: "0", count: 1 });
    assert.deepEqual(review.weakSounds.map(item => item.label), ["声母 sh", "零声母", "韵母 ao"]);
  });

  it("粤拼去掉声调和音节间隔，识别 ng、kw 和入声韵尾", () => {
    const review = buildRideReview([
      sample(station("hongkong", "牛頭角"), { misses: [1, 3, 9] }),
      sample(station("hongkong", "葵興"), { misses: [1] }),
    ], "jyutping", "xiaohe");
    assert.deepEqual(review.weakSounds.map(item => item.label),
      ["声母 ng", "韵母 au", "韵母 ok", "声母 kw"]);
  });

  it("汉字一次上屏的错误对应当时的目标位置", () => {
    const state = createMatchState("苹果园", true);
    const result = matchHanziChunk(state, "平苹锅果园");
    assert.equal(result.state.isComplete, true);
    assert.deepEqual(result.missedIndices, [0, 1]);
    assert.equal(result.wrongCount, 2);
  });

  it("英文保留单词空格，汉字跳过装饰符，越界下标不生成诊断", () => {
    const english = buildRideReview([
      sample(station("london", "Harrow & Wealdstone"), { misses: [6, 7, -1, 99] }),
    ], "english", "xiaohe");
    assert.deepEqual(english.weakKeys, [{ label: "空格", count: 1 }, { label: "w", count: 1 }]);
    assert.equal(english.errorStations[0].count, 2);
    assert.deepEqual(english.weakSounds, []);
    const hanzi = buildRideReview([
      sample(station("shanghai", "一大会址·黄陂南路"), { misses: [4] }),
    ], "hanzi", "xiaohe");
    assert.deepEqual(hanzi.weakKeys, [{ label: "黄", count: 1 }]);
    assert.deepEqual(hanzi.weakSounds, []);
  });
});
