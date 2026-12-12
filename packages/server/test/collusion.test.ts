import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_CONFIG, type Input, type Side } from "../../engine/src/index.ts";
import { analyse, pairHistories } from "../src/collusion.ts";

const config = { ...DEFAULT_CONFIG, players: 4, questions: 1, secondsPerQuestion: 10 };
/** Seats 0 and 1 are people; seats 2 and 3 are bots. */
const humans = [true, true, false, false];
let clock = 0;
const order = (
  player: number,
  side: Side,
  price: number,
  qty: number,
  contract?: number,
): Input => ({
  kind: "submit",
  t: ++clock,
  player,
  command: { kind: "place", side, price, qty, ...(contract === undefined ? {} : { contract }) },
});
/**
 * One log-scale question with the answer 100 and a bot bidding 90. The bot shows no offer, so
 * a bid above the market rests instead of trading with the bot.
 */
const question = (trades: Input[]): Input[] => [
  { kind: "open", t: 0 },
  order(2, "buy", 90, 5),
  ...trades,
  { kind: "step", t: 10_000 },
  { kind: "settle", t: 10_000, answer: 100 },
];

test("two people trading with each other far from the book are flagged", () => {
  // Seat 1 bids 1000 for something the only other bid prices at 90, and seat 0 sells into it.
  const [pair] = analyse(
    config,
    question([order(1, "buy", 1000, 5), order(0, "sell", 1000, 5)]),
    humans,
  );
  assert.ok(pair);
  assert.deepEqual([pair.a, pair.b, pair.lots, pair.farLots, pair.unpricedLots], [0, 1, 5, 5, 0]);
  assert.deepEqual([pair.shareA, pair.shareB], [1, 1]);
  // The buyer paid 1000 for lots worth 100: 5 x 100 x ln(1000 / 100) = 1151.3 points to seat 0.
  assert.equal(pair.transfer, 1151.3);
  assert.equal(pair.flagged, true);
});

test("the same trade at the market price is not flagged", () => {
  const [pair] = analyse(
    config,
    question([order(1, "buy", 105, 5), order(0, "sell", 105, 5)]),
    humans,
  );
  assert.ok(pair);
  assert.deepEqual([pair.lots, pair.farLots], [5, 0]);
  // 5 x 100 x ln(105 / 100) = 24.4 points to the seller.
  assert.equal(pair.transfer, 24.4);
  assert.equal(pair.flagged, false);
});

test("people who trade mostly with the rest of the table are not flagged", () => {
  const inputs = question([
    order(1, "buy", 1000, 4),
    order(0, "sell", 1000, 4),
    // Each then trades 5 more lots with a bot: seat 0 hits the bid, seat 1 lifts a new offer.
    order(0, "sell", 90, 5),
    order(3, "sell", 110, 5),
    order(1, "buy", 110, 5),
  ]);
  const [pair] = analyse(config, inputs, humans);
  assert.ok(pair);
  assert.deepEqual([pair.lots, pair.farLots], [4, 4]);
  assert.deepEqual([pair.shareA, pair.shareB], [0.444, 0.444]);
  assert.equal(pair.flagged, false);
});

test("a trade with nothing to compare against is counted as unpriced, not as far", () => {
  const inputs: Input[] = [
    { kind: "open", t: 0 },
    order(1, "buy", 1000, 5),
    order(0, "sell", 1000, 5),
    { kind: "step", t: 10_000 },
    { kind: "settle", t: 10_000, answer: 100 },
  ];
  const [pair] = analyse(config, inputs, humans);
  assert.ok(pair);
  assert.deepEqual([pair.lots, pair.farLots, pair.unpricedLots, pair.flagged], [5, 0, 5, false]);
});

test("trades between a person and a bot make no pair", () => {
  assert.deepEqual(analyse(config, question([order(0, "sell", 90, 5)]), humans), []);
});

test("on a multiple-choice question each option is judged against its own book", () => {
  const inputs: Input[] = [
    { kind: "open", t: 0, scale: "linear", contracts: 2 },
    // A bot bids 20 for option B. Seat 1 pays seat 0 90 for it: 70 points above that bid.
    order(2, "buy", 20, 5, 1),
    order(0, "sell", 90, 4, 1),
    order(1, "buy", 90, 4, 1),
    { kind: "step", t: 10_000 },
    { kind: "settle", t: 10_000, answer: [100, 0] },
  ];
  const [pair] = analyse(config, inputs, humans);
  assert.ok(pair);
  assert.deepEqual([pair.lots, pair.farLots], [4, 4]);
  // Option B settles at 0: the buyer loses 4 x 90 = 360 points to seat 0.
  assert.equal(pair.transfer, 360);
  assert.equal(pair.flagged, true);
});

test("a pair where one side gains in every match is marked one-way after three matches", () => {
  const match = (transfer: number, flagged = false, rated = true) => ({
    rated,
    players: ["ann", "bob", null, null],
    pairs: [
      { a: 0, b: 1, lots: 6, farLots: 0, unpricedLots: 0, shareA: 1, shareB: 1, transfer, flagged },
    ],
  });
  const [oneWay] = pairHistories([
    match(150),
    match(100, true),
    match(80),
    match(999, true, false),
  ]);
  assert.deepEqual(oneWay, {
    a: "ann",
    b: "bob",
    matches: 3,
    flagged: 1,
    transfer: 330,
    aGained: 3,
    bGained: 0,
    oneWay: true,
  });
  // Gains going both ways, or too few matches, are ordinary play.
  assert.equal(pairHistories([match(400), match(-50), match(300)])[0]!.oneWay, false);
  assert.equal(pairHistories([match(400), match(300)])[0]!.oneWay, false);
  assert.equal(pairHistories([match(50), match(60), match(70)])[0]!.oneWay, false);
});

test("a pair is the same pair whichever seats they sat in", () => {
  const stats = { lots: 6, farLots: 0, unpricedLots: 0, shareA: 1, shareB: 1, flagged: false };
  const [history] = pairHistories([
    { rated: true, players: ["ann", "bob"], pairs: [{ a: 0, b: 1, transfer: 100, ...stats }] },
    { rated: true, players: ["bob", "ann"], pairs: [{ a: 0, b: 1, transfer: -40, ...stats }] },
  ]);
  // Ann gained 100 in the first match and 40 in the second, where she sat in seat 1.
  assert.deepEqual(
    [history!.a, history!.b, history!.transfer, history!.aGained],
    ["ann", "bob", 140, 2],
  );
});
