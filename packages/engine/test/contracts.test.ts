import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bookView,
  createMatch,
  DEFAULT_CONFIG,
  type Input,
  openQuestion,
  playerView,
  replay,
  settle,
  step,
  submit,
} from "../src/index.ts";

const config = { ...DEFAULT_CONFIG, players: 3, questions: 1, secondsPerQuestion: 10 };

test("each contract of a question has its own book and settles at its own answer", () => {
  const match = createMatch(config);
  openQuestion(match, 0, "linear", 3);
  // Player 1 offers option B at 40; player 0 takes 2 lots. Player 0 also pays 30 for option A.
  submit(match, 1, { kind: "place", side: "sell", price: 40, qty: 2, contract: 1 }, 1);
  submit(match, 0, { kind: "place", side: "buy", price: 40, qty: 2, contract: 1 }, 2);
  submit(match, 2, { kind: "place", side: "sell", price: 30, qty: 1 }, 3);
  submit(match, 0, { kind: "place", side: "buy", price: 30, qty: 1, contract: 0 }, 4);
  assert.deepEqual(
    [0, 1, 2].map((contract) => playerView(match, 0, contract).position),
    [1, 2, 0],
  );
  step(match, 10_000);
  // Option B is right: its contract settles at 100, the others at 0.
  const events = settle(match, [0, 100, 0], 10_000);
  const settled = events.find((event) => event.type === "settled");
  assert.ok(settled?.type === "settled");
  // Player 0: 2 x (100 - 40) on B and 1 x (0 - 30) on A.
  assert.deepEqual(
    settled.results.map((result) => result.total),
    [90, -120, 30],
  );
  assert.deepEqual(settled.results[0]!.legs, [
    { position: 1, avgCost: 30, realized: 0, settlement: -30 },
    { position: 2, avgCost: 40, realized: 0, settlement: 120 },
    { position: 0, avgCost: null, realized: 0, settlement: 0 },
  ]);
  // Places on the question: player 0 made the most, player 1 the least.
  assert.deepEqual(match.totals, [1, 3, 2]);
});

test("orders in different contracts never trade with each other", () => {
  const match = createMatch(config);
  openQuestion(match, 0, "linear", 2);
  submit(match, 0, { kind: "place", side: "buy", price: 60, qty: 1, contract: 0 }, 1);
  const sell = submit(match, 1, { kind: "place", side: "sell", price: 50, qty: 1, contract: 1 }, 2);
  assert.ok(sell.ok);
  assert.equal(
    sell.events.some((event) => event.type === "fill"),
    false,
  );
  assert.deepEqual(
    [bookView(match, undefined, 0).bids.length, bookView(match, undefined, 0).asks.length],
    [1, 0],
  );
  assert.deepEqual(
    [bookView(match, undefined, 1).bids.length, bookView(match, undefined, 1).asks.length],
    [0, 1],
  );
});

test("cancel finds an order in any contract and cancel-all clears every contract", () => {
  const match = createMatch(config);
  openQuestion(match, 0, "linear", 3);
  for (const contract of [0, 1, 2]) {
    submit(match, 0, { kind: "place", side: "buy", price: 10, qty: 1, contract }, 1);
  }
  const second = playerView(match, 0, 1).orders[0]!.id;
  assert.equal(submit(match, 1, { kind: "cancel", orderId: second }, 2).ok, false);
  assert.equal(submit(match, 0, { kind: "cancel", orderId: second }, 2).ok, true);
  assert.equal(playerView(match, 0, 1).orders.length, 0);
  submit(match, 0, { kind: "cancelAll" }, 3);
  assert.deepEqual(
    [0, 1, 2].map((contract) => playerView(match, 0, contract).orders.length),
    [0, 0, 0],
  );
});

test("a contract number outside the question is refused and changes nothing", () => {
  const match = createMatch(config);
  openQuestion(match, 0, "linear", 2);
  for (const contract of [2, -1, 0.5]) {
    const result = submit(match, 0, { kind: "place", side: "buy", price: 50, qty: 1, contract }, 1);
    assert.deepEqual(result, { ok: false, reason: "bad_contract" });
  }
  assert.equal(match.seq, 1);
  assert.throws(() => openQuestion(createMatch(config), 0, "linear", 9), /1 to 8 contracts/);
});

test("settling needs one answer per contract", () => {
  const match = createMatch(config);
  openQuestion(match, 0, "linear", 2);
  step(match, 10_000);
  assert.throws(() => settle(match, 100, 10_000), /one answer per contract/);
  assert.throws(() => settle(match, [100, 150], 10_000), /outside this scale/);
});

test("a single-contract question keeps its events free of contract numbers", () => {
  const match = createMatch(config);
  const opened = openQuestion(match, 0);
  assert.equal("contracts" in opened[0]!, false);
  submit(match, 0, { kind: "place", side: "sell", price: 150, qty: 1 }, 1);
  const buy = submit(match, 1, { kind: "place", side: "buy", price: 150, qty: 1 }, 2);
  assert.ok(buy.ok);
  for (const event of buy.events) assert.equal("contract" in event, false);
  assert.equal(match.tape.length, 1);
});

test("a match with a multi-contract question replays to the same events", () => {
  const inputs: Input[] = [
    { kind: "open", t: 0, scale: "linear", contracts: 3 },
    {
      kind: "submit",
      t: 1,
      player: 1,
      command: { kind: "place", side: "sell", price: 40, qty: 2, contract: 2 },
    },
    {
      kind: "submit",
      t: 2,
      player: 0,
      command: { kind: "place", side: "buy", price: 45, qty: 1, contract: 2 },
    },
    { kind: "step", t: 10_000 },
    { kind: "settle", t: 10_000, answer: [0, 0, 100] },
  ];
  const first = replay(config, inputs);
  const second = replay(config, inputs);
  assert.deepEqual(first.events, second.events);
  // Bought 1 lot of the right option at the resting price of 40.
  assert.deepEqual(
    first.match.results[0]!.map((r) => r.total),
    [60, -60, 0],
  );
  const fill = first.events.find((event) => event.type === "fill");
  assert.ok(fill?.type === "fill");
  assert.equal(fill.contract, 2);
});
