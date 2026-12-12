import assert from "node:assert/strict";
import { test } from "node:test";
import { bookView, playerView, submit } from "../src/index.ts";
import { fillsOf, order, table } from "./helpers.ts";

test("an incoming order fills the best price first, then the oldest order at that price", () => {
  const m = table(4);
  order(m, 0, "sell", 100);
  order(m, 2, "sell", 100);
  order(m, 3, "sell", 90);
  assert.deepEqual(fillsOf(order(m, 1, "buy", 100, 2)), [
    [1, 3, 90, 1],
    [1, 0, 100, 1],
  ]);
  assert.deepEqual(
    bookView(m).asks.map((l) => [l.price, l.qty]),
    [[100, 1]],
  );
});

test("a trade happens at the resting order's price and the remainder rests at the limit", () => {
  const m = table();
  order(m, 0, "sell", 100, 2);
  const events = order(m, 1, "buy", 120, 5);
  assert.deepEqual(fillsOf(events), [[1, 0, 100, 2]]);
  assert.deepEqual(
    bookView(m).bids.map((l) => [l.price, l.qty]),
    [[120, 3]],
  );
  assert.deepEqual(bookView(m).asks, []);
});

test("an order never trades through its limit price", () => {
  const m = table();
  order(m, 0, "sell", 100);
  order(m, 2, "sell", 150, 5);
  assert.deepEqual(fillsOf(order(m, 1, "buy", 120, 3)), [[1, 0, 100, 1]]);
  assert.deepEqual(
    bookView(m).bids.map((l) => [l.price, l.qty]),
    [[120, 2]],
  );
});

test("a bid off the grid rounds down and an ask rounds up", () => {
  const m = table();
  order(m, 0, "buy", 330.4);
  order(m, 1, "sell", 330.4);
  assert.equal(bookView(m).bids[0]!.price, 330);
  assert.equal(bookView(m).asks[0]!.price, 331);
});

test("crossing your own order cancels it instead of trading, and the book stays uncrossed", () => {
  const m = table();
  order(m, 0, "sell", 100, 2);
  order(m, 1, "sell", 100, 1);
  const events = order(m, 0, "buy", 100, 3);
  assert.deepEqual(
    events.flatMap((e) => (e.type === "order_cancelled" ? [[e.player, e.qty, e.reason]] : [])),
    [[0, 2, "self_trade"]],
  );
  assert.deepEqual(fillsOf(events), [[0, 1, 100, 1]]);
  assert.deepEqual(
    bookView(m).bids.map((l) => [l.price, l.qty]),
    [[100, 2]],
  );
  assert.deepEqual(bookView(m).asks, []);
});

test("a level shows total quantity and order count, and each order its place in the queue", () => {
  const m = table();
  order(m, 0, "buy", 100, 4);
  order(m, 1, "buy", 100, 2);
  assert.deepEqual(bookView(m).bids, [{ tick: 1800, price: 100, qty: 6, orders: 2 }]);
  assert.equal(playerView(m, 1).orders[0]!.ahead, 4);
  assert.equal(playerView(m, 0).orders[0]!.ahead, 0);
});

test("a player cancels one order or all of them, but never someone else's", () => {
  const m = table();
  order(m, 0, "buy", 100);
  order(m, 0, "buy", 90);
  order(m, 1, "sell", 200);
  const mine = playerView(m, 0).orders.map((o) => o.id);
  const theirs = playerView(m, 1).orders[0]!.id;
  assert.deepEqual(submit(m, 0, { kind: "cancel", orderId: theirs }, 10), {
    ok: false,
    reason: "unknown_order",
  });
  assert.equal(submit(m, 0, { kind: "cancel", orderId: mine[0]! }, 11).ok, true);
  assert.deepEqual(
    playerView(m, 0).orders.map((o) => o.price),
    [90],
  );
  assert.equal(submit(m, 0, { kind: "cancelAll" }, 12).ok, true);
  assert.deepEqual(playerView(m, 0).orders, []);
  assert.equal(playerView(m, 1).orders.length, 1);
});
