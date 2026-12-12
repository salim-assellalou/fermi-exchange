import assert from "node:assert/strict";
import { test } from "node:test";
import type { OwnOrder, Side } from "../../engine/src/index.ts";
import {
  type Action,
  bestOfOthers,
  FILL_DELAY_MS,
  freshLive,
  type Live,
  type MyFill,
  nudgeMid,
  nudgeSpread,
  observe,
  PENDING_MS,
  QUOTE_THROTTLE_MS,
  rearm,
  reconcile,
} from "../src/live.ts";

const order = (id: number, side: Side, price: number, qty: number): OwnOrder => ({
  id,
  side,
  price,
  qty,
  ahead: 0,
});
const NONE = { bid: undefined, ask: undefined };
const QUOTE = { bid: 90, ask: 110 };

/** A live quote with both sides resting: bid 2 at 90 as order 1, ask 2 at 110 as order 2. */
function working(): { live: Live; orders: OwnOrder[] } {
  const sent = reconcile(freshLive(), QUOTE, 2, [], [], NONE, 0);
  const orders = [order(1, "buy", 90, 2), order(2, "sell", 110, 2)];
  return { live: observe(sent.live, orders, [], 10, "keep").live, orders };
}

test("switching on places a bid and an ask and adopts them once the server shows them", () => {
  const sent = reconcile(freshLive(), QUOTE, 2, [], [], NONE, 0);
  assert.deepEqual(sent.actions, [
    { kind: "place", side: "buy", price: 90, qty: 2 },
    { kind: "place", side: "sell", price: 110, qty: 2 },
  ]);
  assert.equal(sent.live.buy.phase, "pending");
  const { live } = working();
  assert.deepEqual(live.buy, {
    phase: "working",
    id: 1,
    price: 90,
    size: 2,
    left: 2,
    fillsSeen: 0,
  });
  assert.equal(live.sell.phase, "working");
});

test("an order of the player's that was already at the price is not taken for the new one", () => {
  const mine = [order(7, "buy", 90, 5)];
  const sent = reconcile(freshLive(), QUOTE, 2, mine, [], NONE, 0);
  const seen = observe(sent.live, [...mine, order(9, "sell", 110, 2)], [], 10, "keep").live;
  assert.equal(seen.buy.phase, "pending");
  const later = observe(seen, [...mine, order(8, "buy", 90, 2)], [], 20, "keep").live;
  assert.equal(later.buy.phase === "working" && later.buy.id, 8);
});

test("moving the mid cancels both orders before it places the new ones", () => {
  const { live, orders } = working();
  const moved = reconcile(live, { bid: 180, ask: 220 }, 2, orders, [], NONE, 1000);
  assert.deepEqual(moved.actions, [
    { kind: "cancel", id: 1 },
    { kind: "cancel", id: 2 },
    { kind: "place", side: "buy", price: 180, qty: 2 },
    { kind: "place", side: "sell", price: 220, qty: 2 },
  ]);
});

test("a quote that has not changed sends nothing", () => {
  const { live, orders } = working();
  const again = reconcile(live, QUOTE, 2, orders, [], NONE, 1000);
  assert.deepEqual(again.actions, []);
  assert.equal(again.live, live);
});

test("a side whose price is unchanged keeps its order and its place in the queue", () => {
  const { live, orders } = working();
  const moved = reconcile(live, { bid: 90, ask: 120 }, 2, orders, [], NONE, 1000);
  assert.deepEqual(moved.actions, [
    { kind: "cancel", id: 2 },
    { kind: "place", side: "sell", price: 120, qty: 2 },
  ]);
  assert.equal(moved.live.buy, live.buy);
});

test("a change of quantity replaces both orders", () => {
  const { live, orders } = working();
  const actions = reconcile(live, QUOTE, 5, orders, [], NONE, 1000).actions;
  assert.equal(actions.filter((a) => a.kind === "cancel").length, 2);
  assert.deepEqual(actions.at(-1), { kind: "place", side: "sell", price: 110, qty: 5 });
});

test("requotes are spaced out: a second change inside the throttle waits", () => {
  const { live, orders } = working();
  const first = reconcile(live, { bid: 91, ask: 110 }, 2, orders, [], NONE, 1000);
  assert.equal(first.actions.length, 2);
  const adopted = observe(first.live, [order(3, "buy", 91, 2), orders[1]!], [], 1010, "keep").live;
  const early = reconcile(
    adopted,
    { bid: 92, ask: 110 },
    2,
    [],
    [],
    NONE,
    1000 + QUOTE_THROTTLE_MS - 1,
  );
  assert.deepEqual(early.actions, []);
  const due = reconcile(adopted, { bid: 92, ask: 110 }, 2, [], [], NONE, 1000 + QUOTE_THROTTLE_MS);
  assert.equal(due.actions.length, 2);
});

test("a bid that would trade with a resting ask is held back, and placed once it would not", () => {
  const held = reconcile(freshLive(), QUOTE, 2, [], [], { bid: undefined, ask: 85 }, 0);
  assert.deepEqual(held.actions, [{ kind: "place", side: "sell", price: 110, qty: 2 }]);
  assert.equal(held.live.buy.phase, "idle");
  const free = reconcile(held.live, QUOTE, 2, [], [], { bid: undefined, ask: 95 }, 1000);
  assert.deepEqual(free.actions, [{ kind: "place", side: "buy", price: 90, qty: 2 }]);
});

test("a resting bid is pulled when the mid is moved through someone's ask", () => {
  const { live, orders } = working();
  const moved = reconcile(live, { bid: 180, ask: 220 }, 2, orders, [], { bid: 80, ask: 150 }, 1000);
  assert.deepEqual(moved.actions, [
    { kind: "cancel", id: 1 },
    { kind: "cancel", id: 2 },
    { kind: "place", side: "sell", price: 220, qty: 2 },
  ]);
  assert.deepEqual(moved.live.buy, { phase: "idle", notBefore: 0 });
});

test("the book the quote must not cross leaves out the live quote's own lots", () => {
  const { live } = working();
  const bids = [
    { price: 90, qty: 2 },
    { price: 80, qty: 4 },
  ];
  const asks = [
    { price: 110, qty: 5 },
    { price: 120, qty: 1 },
  ];
  // The bid at 90 is all ours; three of the five lots at 110 are someone else's.
  assert.deepEqual(bestOfOthers(bids, asks, live), { bid: 80, ask: 110 });
  assert.deepEqual(bestOfOthers([], [], live), { bid: undefined, ask: undefined });
});

test("keep quoting: a filled bid comes back after the fill delay, at full size", () => {
  const { live, orders } = working();
  const fills: MyFill[] = [{ side: "buy", price: 90, qty: 2, passive: true }];
  const gone = observe(live, [orders[1]!], fills, 2000, "keep");
  assert.deepEqual(gone.live.buy, { phase: "idle", notBefore: 2000 + FILL_DELAY_MS });
  const early = reconcile(gone.live, QUOTE, 2, [orders[1]!], fills, NONE, 2500);
  assert.deepEqual(early.actions, []);
  const due = reconcile(gone.live, QUOTE, 2, [orders[1]!], fills, NONE, 2000 + FILL_DELAY_MS);
  assert.deepEqual(due.actions, [{ kind: "place", side: "buy", price: 90, qty: 2 }]);
});

test("keep quoting: a partly filled bid keeps its place in the queue", () => {
  const { live, orders } = working();
  const part = observe(live, [order(1, "buy", 90, 1), orders[1]!], [], 2000, "keep");
  assert.deepEqual(part.actions, []);
  assert.equal(part.live.buy.phase === "working" && part.live.buy.left, 1);
  assert.deepEqual(reconcile(part.live, QUOTE, 2, [], [], NONE, 3000).actions, []);
});

test("stop after a fill: the filled side goes off and the other keeps working", () => {
  const { live, orders } = working();
  const fills: MyFill[] = [{ side: "sell", price: 110, qty: 2, passive: true }];
  const gone = observe(live, [orders[0]!], fills, 2000, "pause").live;
  assert.deepEqual(gone.sell, { phase: "off", why: "filled" });
  assert.equal(gone.buy.phase, "working");
  assert.deepEqual(reconcile(gone, QUOTE, 2, [orders[0]!], fills, NONE, 9000).actions, []);
  const back = reconcile(rearm(gone), QUOTE, 2, [orders[0]!], fills, NONE, 9000);
  assert.deepEqual(back.actions, [{ kind: "place", side: "sell", price: 110, qty: 2 }]);
});

test("stop after a fill: a partly filled order has its rest cancelled", () => {
  const { live, orders } = working();
  const part = observe(live, [order(1, "buy", 90, 1), orders[1]!], [], 2000, "pause");
  assert.deepEqual(part.actions, [{ kind: "cancel", id: 1 }]);
  assert.deepEqual(part.live.buy, { phase: "off", why: "filled" });
});

test("an order cancelled by hand is let go, in either setting, and not replaced", () => {
  for (const afterFill of ["keep", "pause"] as const) {
    const { live, orders } = working();
    const gone = observe(live, [orders[1]!], [], 2000, afterFill).live;
    assert.deepEqual(gone.buy, { phase: "off", why: "hand" });
    assert.deepEqual(reconcile(gone, QUOTE, 2, [orders[1]!], [], NONE, 9000).actions, []);
  }
});

test("buying by hand does not make a later hand cancel look like a fill", () => {
  const { live, orders } = working();
  // The player lifts someone's ask at 112, then cancels the live bid.
  const fills: MyFill[] = [{ side: "buy", price: 112, qty: 3, passive: false }];
  const gone = observe(live, [orders[1]!], fills, 2000, "keep").live;
  assert.deepEqual(gone.buy, { phase: "off", why: "hand" });
});

test("an order hit before its cancel arrived counts as a fill of the side being moved", () => {
  const { live, orders } = working();
  const moved = reconcile(live, { bid: 91, ask: 110 }, 2, orders, [], NONE, 1000).live;
  const fills: MyFill[] = [{ side: "buy", price: 90, qty: 2, passive: true }];
  const replaced = [order(3, "buy", 91, 2), orders[1]!];
  const paused = observe(moved, replaced, fills, 1100, "pause");
  assert.deepEqual(paused.actions, [{ kind: "cancel", id: 3 }]);
  assert.deepEqual(paused.live.buy, { phase: "off", why: "filled" });
  assert.equal(observe(moved, replaced, fills, 1100, "keep").live.buy.phase, "working");
});

test("an order the server never shows is taken as refused", () => {
  const sent = reconcile(freshLive(), QUOTE, 2, [], [], NONE, 0).live;
  assert.equal(observe(sent, [], [], PENDING_MS, "keep").live.buy.phase, "pending");
  assert.deepEqual(observe(sent, [], [], PENDING_MS + 1, "keep").live.buy, {
    phase: "off",
    why: "refused",
  });
});

test("with no quote wanted the resting orders are pulled and nothing is placed", () => {
  const { live, orders } = working();
  const pulled = reconcile(live, null, 2, orders, [], NONE, 1000);
  assert.deepEqual(
    pulled.actions.map((a: Action) => a.kind),
    ["cancel", "cancel"],
  );
  assert.equal(pulled.live.sell.phase, "idle");
});

test("a nudge moves the mid one price step, and ten with a bigger step", () => {
  assert.equal(nudgeMid("log", 100, 1), 101);
  assert.equal(nudgeMid("log", 100, -1), 99.9);
  assert.equal(nudgeMid("log", 999, 1), 1000);
  assert.equal(nudgeMid("log", 2_500_000, 10), 2_600_000);
  assert.equal(nudgeMid("linear", 50, 1), 51);
  assert.equal(nudgeMid("linear", 99, 1), 99);
  assert.equal(nudgeMid("linear", 1, -10), 1);
  assert.ok(Number.isNaN(nudgeMid("log", Number.NaN, 1)));
});

test("a spread nudge stays inside the range the slider allows", () => {
  assert.equal(nudgeSpread("log", 40, -1), 39);
  assert.equal(nudgeSpread("log", 295, 10), 300);
  assert.equal(nudgeSpread("linear", 2, -1), 2);
});
