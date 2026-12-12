import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createMatch,
  DEFAULT_CONFIG,
  type Input,
  openQuestion,
  pairScore,
  places,
  replay,
  settle,
  standings,
  step,
  submit,
} from "../src/index.ts";
import { order, table } from "./helpers.ts";

test("the clock closes trading, cancels resting orders and refuses later commands", () => {
  const m = table();
  order(m, 0, "buy", 100, 2);
  assert.deepEqual(step(m, 59_999), []);
  const events = step(m, 60_000);
  assert.deepEqual(
    events.map((e) => e.type),
    ["order_cancelled", "trading_closed"],
  );
  assert.equal(m.phase, "closed");
  assert.deepEqual(submit(m, 1, { kind: "place", side: "sell", price: 100, qty: 1 }, 60_001), {
    ok: false,
    reason: "not_trading",
  });
});

test("a command at or after the closing time is refused even before step runs", () => {
  const m = table();
  assert.equal(submit(m, 0, { kind: "place", side: "buy", price: 100, qty: 1 }, 60_000).ok, false);
});

test("a match runs question by question and ends with standings after the last", () => {
  const m = createMatch({ ...DEFAULT_CONFIG, players: 2, questions: 2 });
  openQuestion(m, 0);
  submit(m, 0, { kind: "place", side: "sell", price: 100, qty: 1 }, 1);
  submit(m, 1, { kind: "place", side: "buy", price: 100, qty: 1 }, 2);
  step(m, 60_000);
  assert.deepEqual(
    settle(m, 200, 60_000).map((e) => e.type),
    ["settled"],
  );
  assert.equal(m.phase, "settled");
  openQuestion(m, 70_000);
  assert.equal(m.accounts[1]!.position, 0, "positions start flat on each question");
  step(m, 130_000);
  const last = settle(m, 50, 130_000);
  assert.deepEqual(
    last.map((e) => e.type),
    ["settled", "match_ended"],
  );
  assert.equal(m.phase, "over");
  assert.deepEqual(standings(m), [1, 0]);
  assert.equal(pairScore(m, 1, 0), 1);
  assert.throws(() => openQuestion(m, 140_000));
});

test("a player who leaves has their orders cancelled, keeps their position and ranks last", () => {
  const m = table();
  order(m, 0, "sell", 100);
  order(m, 1, "buy", 100);
  order(m, 1, "buy", 90, 3);
  const result = submit(m, 1, { kind: "leave" }, 5);
  assert.ok(result.ok);
  assert.deepEqual(
    result.events.map((e) => e.type),
    ["order_cancelled", "player_left"],
  );
  assert.deepEqual(submit(m, 1, { kind: "cancelAll" }, 6), { ok: false, reason: "left" });
  step(m, 60_000);
  settle(m, 1000, 60_000);
  assert.ok(m.results[0]![1]!.total > 200, "the position still settles");
  assert.deepEqual(standings(m), [2, 0, 1]);
  assert.equal(pairScore(m, 1, 0), 0);
});

test("players are placed on each question by what they made, and equal points share a place", () => {
  assert.deepEqual(places([30, -10, 30, 0]), [1.5, 4, 1.5, 3]);
});

test("the lower average place wins, then more questions won, then it is a draw", () => {
  const m = table();
  m.places = [
    [1, 2, 3],
    [3, 1, 2],
  ];
  m.totals = [2, 1.5, 2.5];
  assert.deepEqual(standings(m), [1, 0, 2]);
  assert.equal(pairScore(m, 1, 0), 1);
  m.places = [
    [1, 3, 2],
    [3, 1, 2],
  ];
  m.totals = [2, 2, 2];
  // Players 0 and 1 each won a question; player 2 won none.
  assert.equal(pairScore(m, 0, 1), 0.5);
  assert.equal(pairScore(m, 0, 2), 1);
  assert.deepEqual(standings(m), [0, 1, 2]);
});

test("malformed orders are refused with a reason and change nothing", () => {
  const m = table(2, { maxOpenOrders: 2 });
  const place = (price: unknown, qty: unknown) =>
    submit(m, 0, { kind: "place", side: "buy", price: price as number, qty: qty as number }, 1);
  assert.deepEqual(place(0, 1), { ok: false, reason: "bad_price" });
  assert.deepEqual(place(Number.NaN, 1), { ok: false, reason: "bad_price" });
  assert.deepEqual(place(100, 0), { ok: false, reason: "bad_qty" });
  assert.deepEqual(place(100, 1.5), { ok: false, reason: "bad_qty" });
  assert.deepEqual(place(100, 1e9), { ok: false, reason: "bad_qty" });
  assert.deepEqual(submit(m, 7, { kind: "cancelAll" }, 1), { ok: false, reason: "not_seated" });
  assert.equal(m.seq, 1, "only the question_opened event has happened");
  assert.equal(place(100, 1).ok, true);
  assert.equal(place(101, 1).ok, true);
  assert.deepEqual(place(102, 1), { ok: false, reason: "too_many_orders" });
});

test("replaying the logged inputs reproduces every event exactly", () => {
  const config = { ...DEFAULT_CONFIG, players: 3, questions: 1 };
  const inputs: Input[] = [
    { kind: "open", t: 0 },
    {
      kind: "submit",
      t: 100,
      player: 0,
      command: { kind: "place", side: "sell", price: 105, qty: 2 },
    },
    {
      kind: "submit",
      t: 200,
      player: 1,
      command: { kind: "place", side: "buy", price: 110, qty: 3 },
    },
    {
      kind: "submit",
      t: 300,
      player: 2,
      command: { kind: "place", side: "sell", price: 0, qty: 1 },
    },
    {
      kind: "submit",
      t: 400,
      player: 2,
      command: { kind: "place", side: "sell", price: 108, qty: 1 },
    },
    { kind: "submit", t: 500, player: 1, command: { kind: "cancelAll" } },
    { kind: "step", t: 60_000 },
    { kind: "settle", t: 60_000, answer: 150 },
  ];
  const first = replay(config, inputs);
  const second = replay(config, inputs);
  assert.deepEqual(first.events, second.events);
  assert.deepEqual(
    first.events.map((e) => e.seq),
    first.events.map((_, i) => i + 1),
  );
  assert.equal(first.events.at(-1)!.type, "match_ended");
});
