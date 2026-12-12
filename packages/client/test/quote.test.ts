import assert from "node:assert/strict";
import { test } from "node:test";
import { quoteAround } from "../src/quote.ts";

test("on a number market the ask sits the spread above the bid, around the mid in ratio", () => {
  // 44% spread: the ask is 1.44 x the bid, so each side is a factor of 1.2 from the mid.
  assert.deepEqual(quoteAround("log", 100, 44), { bid: 83.3, ask: 120 });
  assert.deepEqual(quoteAround("log", 2_500_000, 300), { bid: 1_250_000, ask: 5_000_000 });
});

test("the bid rounds down to the grid and the ask up, never tighter than asked", () => {
  // 330 / sqrt(1.01) = 328.36 and 330 x sqrt(1.01) = 331.65 on a grid of 3 figures.
  assert.deepEqual(quoteAround("log", 330, 1), { bid: 328, ask: 332 });
  // 200 / 1.2 = 166.67.
  assert.deepEqual(quoteAround("log", 200, 44), { bid: 166, ask: 240 });
});

test("on a yes/no market the spread is in points, half each side of the mid", () => {
  assert.deepEqual(quoteAround("linear", 50, 10), { bid: 45, ask: 55 });
  assert.deepEqual(quoteAround("linear", 50.5, 5), { bid: 48, ask: 53 });
});

test("a yes/no quote that would leave the scale is held at 1 and 99", () => {
  assert.deepEqual(quoteAround("linear", 3, 10), { bid: 1, ask: 8 });
  assert.deepEqual(quoteAround("linear", 97, 10), { bid: 92, ask: 99 });
});

test("a mid that is not a price, or a spread of nothing, gives no quote", () => {
  assert.equal(quoteAround("log", Number.NaN, 40), null);
  assert.equal(quoteAround("log", 0, 40), null);
  assert.equal(quoteAround("log", 100, 0), null);
  assert.equal(quoteAround("linear", 150, 10), null);
  assert.equal(quoteAround("linear", 0.2, 1), null);
});
