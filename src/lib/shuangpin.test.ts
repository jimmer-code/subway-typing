import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { quanpinToShuangpin } from "./shuangpin";
import type { ShuangpinScheme } from "./types";

const schemes: ShuangpinScheme[] = [
  "xiaohe",
  "ziranma",
  "sogou",
  "microsoft",
  "pinyinjiajia",
  "abc",
];

describe("quanpinToShuangpin", () => {
  it("preserves terminal labels such as T1 and T5 in every scheme", () => {
    for (const scheme of schemes) {
      const prefix = quanpinToShuangpin("ji chang", scheme);
      assert.equal(quanpinToShuangpin("ji chang t1", scheme), `${prefix}t1`);
      assert.equal(quanpinToShuangpin("ji chang t5", scheme), `${prefix}t5`);
    }
  });
});
