import assert from "node:assert/strict";
import test from "node:test";
import { parseMapPath, prepareMapPath, sampleMapPath } from "./map-path";

test("parses the generated M/L map path format", () => {
  assert.deepEqual(parseMapPath("M -1.5 2 L 10 2 L 10 12.25"), [
    { x: -1.5, y: 2 },
    { x: 10, y: 2 },
    { x: 10, y: 12.25 },
  ]);
});

test("samples a polyline by travelled distance and returns its tangent", () => {
  const path = prepareMapPath("M 0 0 L 10 0 L 10 10");
  assert.ok(path);
  assert.deepEqual(sampleMapPath(path, 0.25), { x: 5, y: 0, angle: 0 });
  assert.deepEqual(sampleMapPath(path, 0.75), { x: 10, y: 5, angle: 90 });
});

test("reverses the travel direction without changing the rendered path", () => {
  const path = prepareMapPath("M 0 0 L 10 0 L 10 10", true);
  assert.ok(path);
  assert.deepEqual(sampleMapPath(path, 0.25), { x: 10, y: 5, angle: -90 });
  assert.equal(path.d, "M 0 0 L 10 0 L 10 10");
});
