import assert from "node:assert/strict";
import test from "node:test";
import { shouldOfferSoftKeyboard } from "./input-capabilities";

test("offers the soft-keyboard control on an iPhone", () => {
  assert.equal(
    shouldOfferSoftKeyboard({
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
      platform: "iPhone",
      maxTouchPoints: 5,
    }),
    true
  );
});

test("keeps the control on Android phones and tablets", () => {
  assert.equal(
    shouldOfferSoftKeyboard({
      userAgent:
        "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/138.0 Mobile Safari/537.36",
      platform: "Linux armv8l",
      maxTouchPoints: 5,
      userAgentDataMobile: true,
      userAgentDataPlatform: "Android",
    }),
    true
  );
  assert.equal(
    shouldOfferSoftKeyboard({
      userAgent:
        "Mozilla/5.0 (Linux; Android 14; Tablet) AppleWebKit/537.36 Chrome/138.0 Safari/537.36",
      platform: "Linux armv8l",
      maxTouchPoints: 10,
      userAgentDataMobile: false,
      userAgentDataPlatform: "Android",
    }),
    true
  );
});

test("recognizes iPadOS when Safari reports a desktop-style Mac identity", () => {
  assert.equal(
    shouldOfferSoftKeyboard({
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
      platform: "MacIntel",
      maxTouchPoints: 5,
    }),
    true
  );
});

test("never shows the mobile control on Windows Chrome", () => {
  assert.equal(
    shouldOfferSoftKeyboard({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/138.0 Safari/537.36",
      platform: "Win32",
      maxTouchPoints: 0,
      userAgentDataMobile: false,
      userAgentDataPlatform: "Windows",
    }),
    false
  );
  assert.equal(
    shouldOfferSoftKeyboard({
      userAgent:
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/138.0 Safari/537.36",
      platform: "Win32",
      maxTouchPoints: 10,
      userAgentDataMobile: true,
      userAgentDataPlatform: "Windows",
    }),
    false
  );
});

test("does not show the mobile control on macOS Chrome", () => {
  assert.equal(
    shouldOfferSoftKeyboard({
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/138.0 Safari/537.36",
      platform: "MacIntel",
      maxTouchPoints: 0,
      userAgentDataMobile: false,
      userAgentDataPlatform: "macOS",
    }),
    false
  );
});
