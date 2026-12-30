import assert from "node:assert/strict";
import { test } from "node:test";
import { clampRulerGrams, snapRulerGrams, stepRulerGrams, visibleRulerTicks } from "../src/portion-ruler-math";

test("clampRulerGrams keeps exact values within the ruler bounds", () => {
  assert.deepEqual([0, 5, 229, 1000, 1500].map(clampRulerGrams), [5, 5, 229, 1000, 1000]);
});

test("snapRulerGrams rounds to the nearest 5 g inside the ruler bounds", () => {
  assert.deepEqual([7, 8, 229, 2, 1200].map(snapRulerGrams), [5, 10, 230, 5, 1000]);
});

test("stepRulerGrams uses a 100 g baseline for empty input and snaps ordinary steps", () => {
  assert.equal(stepRulerGrams(null, 5), 105);
  assert.equal(stepRulerGrams(null, -5), 95);
  assert.equal(stepRulerGrams(178, 5), 185);
  assert.equal(stepRulerGrams(178, -5), 175);
  assert.equal(stepRulerGrams(175, 50), 225);
  assert.equal(stepRulerGrams(1000, 5), 1000);
});

test("stepRulerGrams preserves existing small quantities when decreasing and snaps increases", () => {
  assert.equal(stepRulerGrams(3, -5), 3);
  assert.equal(stepRulerGrams(3, -50), 3);
  assert.equal(stepRulerGrams(5, -5), 5);
  assert.equal(stepRulerGrams(3, 5), 10);
  assert.equal(stepRulerGrams(0.5, 5), 5);
});

test("stepRulerGrams adjusts existing values above the ruler range without a jump", () => {
  assert.equal(stepRulerGrams(1200, -5), 1195);
  assert.equal(stepRulerGrams(1200, 5), 1205);
  assert.equal(stepRulerGrams(1002, -5), 997);
  assert.equal(stepRulerGrams(99_999, 5), 100_000);
  assert.equal(stepRulerGrams(100_000, -50), 99_950);
});

test("visibleRulerTicks renders only the buffered window with distinct major and half-major ticks", () => {
  const ticks = visibleRulerTicks(178, 160);
  assert.deepEqual(ticks.map(({ grams }) => grams), [100, 110, 120, 130, 140, 150, 160, 170, 180, 190, 200, 210, 220, 230, 240, 250]);
  assert.deepEqual(ticks.filter(({ major }) => major).map(({ grams }) => grams), [100, 200]);
  assert.deepEqual(ticks.filter(({ halfMajor }) => halfMajor).map(({ grams }) => grams), [150, 250]);
  assert.equal(ticks.find(({ grams }) => grams === 180)?.offsetPx, 3.2);
  assert.equal(ticks.find(({ grams }) => grams === 170)?.offsetPx, -12.8);
});

test("visibleRulerTicks includes the scale ends and keeps ticks inside 0–1000 g", () => {
  const start = visibleRulerTicks(5, 160);
  const end = visibleRulerTicks(1000, 160);
  assert.equal(start[0]?.grams, 0);
  assert.equal(start.at(-1)?.grams, 80);
  assert.equal(end[0]?.grams, 920);
  assert.deepEqual(end.at(-1), { grams: 1000, offsetPx: 0, major: true, halfMajor: false });
});
