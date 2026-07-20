import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildPkInviteText,
  normalizePkRoomCode,
} from "./pk-client";
import { pkJourneyPosition } from "./pk-types";

describe("PK invitation links", () => {
  it("normalizes a shared room code", () => {
    assert.equal(normalizePkRoomCode("abc-234"), "ABC234");
    assert.equal(normalizePkRoomCode("io10"), "");
  });

  it("builds the invite text with the direct join URL", () => {
    assert.equal(
      buildPkInviteText(
        "https://typing.lemonation.cloud",
        "shenzhen",
        "abc234"
      ),
      [
        "【地铁打字】1 对 1 PK 邀请",
        "点击链接直接加入：https://typing.lemonation.cloud/pk/shenzhen/?code=ABC234",
      ].join("\n")
    );
  });
});

describe("pkJourneyPosition", () => {
  it("keeps both players at the first station until it is completed", () => {
    assert.equal(
      pkJourneyPosition({
        currentStationIndex: 0,
        currentTargetTyped: 4,
        currentTargetTotal: 5,
      }),
      0
    );
  });

  it("places the ghost between the previous and current target station", () => {
    assert.equal(
      pkJourneyPosition({
        currentStationIndex: 3,
        currentTargetTyped: 2,
        currentTargetTotal: 4,
      }),
      2.5
    );
  });

  it("clamps malformed target progress to the active route segment", () => {
    assert.equal(
      pkJourneyPosition({
        currentStationIndex: 2,
        currentTargetTyped: 12,
        currentTargetTotal: 4,
      }),
      2
    );
    assert.equal(
      pkJourneyPosition({
        currentStationIndex: 2,
        currentTargetTyped: -1,
        currentTargetTotal: 4,
      }),
      1
    );
  });
});
