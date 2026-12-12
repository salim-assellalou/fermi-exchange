import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createMatch,
  DEFAULT_CONFIG,
  type Event,
  mulberry32,
  openQuestion,
  playerView,
  settle,
  step,
  submit,
} from "../src/index.ts";
import { order, table } from "./helpers.ts";

const near = (actual: number, expected: number, tolerance = 0.005) =>
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${actual} is not within ${tolerance} of ${expected}`,
  );

function settleAt(m: ReturnType<typeof table>, answer: number) {
  step(m, m.closesAt);
  const settled = settle(m, answer, m.closesAt).find((e) => e.type === "settled");
  return (settled as Extract<Event, { type: "settled" }>).results;
}

test("a lot bought at 150 settles at 330 - 150 = 180 and the seller loses the same", () => {
  const m = table();
  order(m, 0, "sell", 150);
  order(m, 1, "buy", 150);
  const r = settleAt(m, 330);
  near(r[1]!.settlement, 180);
  near(r[0]!.settlement, -180);
  assert.equal(r[1]!.realized, 0);
  assert.equal(r[2]!.total, 0);
});

test("selling part of a long position realizes P&L against average cost and keeps the rest open", () => {
  const m = table();
  order(m, 0, "sell", 100, 2);
  order(m, 1, "buy", 100, 2);
  order(m, 0, "buy", 200, 1);
  order(m, 1, "sell", 200, 1);
  // 200 - 100 = 100 for the seller of the round trip.
  const view = playerView(m, 1);
  near(view.realized, 100);
  assert.equal(view.position, 1);
  near(view.avgCost!, 100, 1e-9);
  const r = settleAt(m, 100);
  near(r[1]!.total, 100);
  near(r[0]!.total, -100);
});

test("average cost is the mean of the entry prices", () => {
  const m = table();
  order(m, 0, "sell", 100);
  order(m, 0, "sell", 400);
  order(m, 1, "buy", 400, 2);
  near(playerView(m, 1).avgCost!, 250, 1e-9);
  order(m, 2, "buy", 250, 2);
  order(m, 1, "sell", 250, 2);
  near(playerView(m, 1).realized, 0, 1e-9);
  assert.equal(playerView(m, 1).avgCost, null);
});

test("a short position realizes when bought back lower", () => {
  const m = table();
  order(m, 0, "buy", 400);
  order(m, 1, "sell", 400);
  order(m, 0, "sell", 100);
  order(m, 1, "buy", 100);
  // 400 - 100 = 300
  near(playerView(m, 1).realized, 300);
  assert.equal(playerView(m, 1).position, 0);
});

test("trading through zero closes the old position and opens the new one at the trade price", () => {
  const m = table();
  order(m, 0, "sell", 100);
  order(m, 1, "buy", 100);
  order(m, 0, "buy", 200, 3);
  order(m, 1, "sell", 200, 3);
  const view = playerView(m, 1);
  near(view.realized, 100);
  assert.equal(view.position, -2);
  near(view.avgCost!, 200, 1e-9);
});

test("with no cap, each player's total equals the sum of qty x (answer - price) over their trades", () => {
  const rng = mulberry32(42);
  const m = table(4);
  const answer = 517;
  const expected = [0, 0, 0, 0];
  for (let i = 0; i < 400; i++) {
    const player = Math.floor(rng() * 4);
    const side = rng() < 0.5 ? "buy" : "sell";
    const events = order(m, player, side, 300 + rng() * 400, 1 + Math.floor(rng() * 5));
    for (const e of events) {
      if (e.type !== "fill") continue;
      const points = e.qty * (answer - e.price);
      expected[e.buyer]! += points;
      expected[e.seller]! -= points;
    }
  }
  assert.ok(m.tape.length > 100, "the random orders should trade often");
  const r = settleAt(m, answer);
  for (const [player, result] of r.entries()) near(result.total, expected[player]!, 1e-6);
  near(
    r.reduce((sum, result) => sum + result.total, 0),
    0,
    1e-6,
  );
});

test("a settlement cap limits each open lot but never realized P&L", () => {
  const m = table(3, { settleCapPerLot: 300 });
  order(m, 0, "sell", 1, 2);
  order(m, 1, "buy", 1, 2);
  // 330 - 1 = 329 a lot uncapped.
  const r = settleAt(m, 330);
  assert.equal(r[1]!.settlement, 600);
  assert.equal(r[0]!.settlement, -600);
});

test("a yes/no lot bought at 30 makes 70 if the answer is yes and loses 30 if it is no", () => {
  for (const [answer, expected] of [
    [100, 70],
    [0, -30],
  ] as const) {
    const m = createMatch({ ...DEFAULT_CONFIG, players: 2 });
    openQuestion(m, 0, "linear");
    submit(m, 0, { kind: "place", side: "sell", price: 30, qty: 1 }, 1);
    submit(m, 1, { kind: "place", side: "buy", price: 30.9, qty: 1 }, 2);
    assert.deepEqual(submit(m, 1, { kind: "place", side: "buy", price: 100, qty: 1 }, 3), {
      ok: false,
      reason: "bad_price",
    });
    const r = settleAt(m, answer);
    assert.equal(r[1]!.total, expected);
    assert.equal(r[0]!.total, -expected);
  }
});
