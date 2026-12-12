import assert from "node:assert/strict";
import { test } from "node:test";
import { isValidPrice, priceOf, snap } from "../src/index.ts";

test("prices on the grid have exactly three significant figures", () => {
  assert.equal(priceOf(snap(330, "nearest")), 330);
  assert.equal(priceOf(snap(330.4, "down")), 330);
  assert.equal(priceOf(snap(330.4, "up")), 331);
  assert.equal(priceOf(snap(0.012345, "down")), 0.0123);
  assert.equal(priceOf(snap(8.0658e67, "down")), 8.06e67);
  assert.equal(priceOf(snap(8.0658e67, "up")), 8.07e67);
});

test("the grid steps from 999 to 1000 to 1010 across a power of ten", () => {
  const t999 = snap(999, "nearest");
  assert.equal(priceOf(t999 + 1), 1000);
  assert.equal(priceOf(t999 + 2), 1010);
  assert.equal(priceOf(snap(999.5, "up")), 1000);
  assert.equal(priceOf(snap(1004, "down")), 1000);
  assert.equal(priceOf(snap(1004, "up")), 1010);
});

test("every tick maps to a distinct price and back, in increasing order", () => {
  let previous = 0;
  for (let tick = -8000; tick <= 80000; tick++) {
    const price = priceOf(tick);
    assert.ok(price > previous, `tick ${tick}`);
    assert.equal(snap(price, "down"), tick);
    assert.equal(snap(price, "up"), tick);
    previous = price;
  }
});

test("zero, negative, non-finite and non-numeric prices are invalid", () => {
  for (const bad of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, "330", null, 1e-12, 1e120]) {
    assert.equal(isValidPrice(bad), false, String(bad));
  }
  assert.equal(isValidPrice(330), true);
});
