import assert from "node:assert/strict";
import { test } from "node:test";
import { fmtAnswer, fmtPoints, fmtPrice, ordinal, parsePrice } from "../src/format.ts";

test("parsePrice reads plain numbers, separators, suffixes and exponents", () => {
  assert.equal(parsePrice("330"), 330);
  assert.equal(parsePrice("1,250"), 1250);
  assert.equal(parsePrice("3.5k"), 3500);
  assert.equal(parsePrice("2.5m"), 2_500_000);
  assert.equal(parsePrice("8.2 billion"), 8_200_000_000);
  assert.equal(parsePrice("1.2e9"), 1.2e9);
  assert.equal(parsePrice("9e30"), 9e30);
  assert.equal(parsePrice("0.000001"), 1e-6);
  assert.equal(parsePrice(" 4 T "), 4e12);
});

test("parsePrice rejects text that is not a positive number", () => {
  for (const text of ["", "abc", "-5", "1.2.3", "5x", "e9"]) {
    assert.ok(Number.isNaN(parsePrice(text)), text);
  }
});

test("prices, answers and points are formatted for the table", () => {
  assert.equal(fmtPrice(330), "330");
  assert.equal(fmtPrice(1_250_000), "1.25M");
  assert.equal(fmtPrice(8.06e67), "8.06e67");
  assert.equal(fmtPrice(42, "linear"), "42");
  assert.equal(fmtAnswer(100, "linear"), "Yes");
  assert.equal(fmtAnswer(0, "linear"), "No");
  assert.equal(fmtAnswer(1234567, "log"), "1,234,567");
  assert.equal(fmtPoints(79.4), "+79.4");
  assert.equal(fmtPoints(-12.6), "−12.6");
  assert.equal(fmtPoints(-2_500_000), "−2.5M");
  assert.equal(fmtPoints(0.0004), "+4.00e-4");
  assert.equal(fmtPoints(0), "0");
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21].map(ordinal), [
    "1st",
    "2nd",
    "3rd",
    "4th",
    "11th",
    "12th",
    "13th",
    "21st",
  ]);
});
