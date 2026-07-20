import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PK_DURATION_SECONDS } from "../../src/lib/pk-types";
import { parsePkClientMessage } from "./protocol";

function createRoom(city: string, inputMethod: string) {
  return parsePkClientMessage(
    JSON.stringify({
      type: "create_room",
      nickname: "粤拼玩家",
      config: {
        city,
        lineId:
          city === "hongkong"
            ? "isl"
            : city === "london"
              ? "bakerloo"
              : "1",
        inputMethod,
        shuangpinScheme: "xiaohe",
        durationSeconds: PK_DURATION_SECONDS,
      },
    })
  );
}

describe("PK input method validation", () => {
  it("accepts Jyutping friend rooms in Hong Kong", () => {
    const result = createRoom("hongkong", "jyutping");
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.message.type, "create_room");
      if (result.message.type === "create_room") {
        assert.equal(result.message.config.inputMethod, "jyutping");
      }
    }
  });

  it("rejects Jyutping rooms outside Hong Kong", () => {
    const result = createRoom("shenzhen", "jyutping");
    assert.equal(result.ok, false);
    if (!result.ok) assert.equal(result.code, "invalid_create_room");
  });

  it("accepts English friend rooms only in London", () => {
    const london = createRoom("london", "english");
    assert.equal(london.ok, true);
    const shenzhen = createRoom("shenzhen", "english");
    assert.equal(shenzhen.ok, false);
    if (!shenzhen.ok) assert.equal(shenzhen.code, "invalid_create_room");
  });
});
