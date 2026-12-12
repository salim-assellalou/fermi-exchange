import assert from "node:assert/strict";
import { test } from "node:test";
import {
  makeReferenceBot,
  mulberry32,
  pairScore,
  REFERENCE_BOTS,
  simulateMatch,
} from "../src/index.ts";

const seatsOf = (ids: string[], seed: number) =>
  ids.map((id, i) => {
    const def = REFERENCE_BOTS.find((d) => d.id === id)!;
    return { bot: makeReferenceBot(def, mulberry32(seed * 100 + i)), noise: def.noise };
  });

test("a simulated match between reference bots trades, sums to zero and refuses nothing", () => {
  const { match, events, refusals } = simulateMatch({
    seats: seatsOf(["ivy", "tess", "dana", "oracle"], 1),
    seed: 1,
  });
  assert.equal(match.phase, "over");
  assert.deepEqual(refusals, []);
  assert.ok(events.filter((e) => e.type === "fill").length >= 20);
  for (const row of match.results) {
    const sum = row.reduce((a, r) => a + r.total, 0);
    assert.ok(Math.abs(sum) <= 1e-9 * Math.max(1, ...row.map((r) => Math.abs(r.total))));
  }
});

test("the same seed gives the same match, event for event", () => {
  const run = () => simulateMatch({ seats: seatsOf(["arno", "sami", "dana"], 7), seed: 7 });
  assert.deepEqual(run().events, run().events);
});

test("the best-informed reference bot beats the worst over forty seeded tables", () => {
  let score = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const { match } = simulateMatch({
      seats: seatsOf(["ivy", "arno", "oracle", "tess"], seed),
      seed,
    });
    score += pairScore(match, 2, 0);
  }
  assert.ok(score >= 30, `oracle scored ${score} of 40 against ivy`);
});

test("on a yes/no market the bots trade whole prices from 1 to 99 and the match sums to zero", () => {
  const { match, events, refusals } = simulateMatch({
    seats: seatsOf(["arno", "tess", "dana", "oracle"], 3),
    seed: 3,
    scale: "linear",
  });
  assert.deepEqual(refusals, []);
  const fills = events.filter((e) => e.type === "fill");
  assert.ok(fills.length >= 10, `${fills.length} fills`);
  for (const fill of fills)
    assert.ok(Number.isInteger(fill.price) && fill.price >= 1 && fill.price <= 99);
  for (const row of match.results) {
    const sum = row.reduce((a, r) => a + r.total, 0);
    assert.ok(Math.abs(sum) <= 1e-9 * Math.max(1, ...row.map((r) => Math.abs(r.total))));
  }
});
