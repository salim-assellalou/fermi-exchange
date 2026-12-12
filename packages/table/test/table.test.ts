import assert from "node:assert/strict";
import { test } from "node:test";
import { replay } from "../../engine/src/index.ts";
import type { TableMsg } from "../../protocol/src/index.ts";
import { type Outgoing, Table, type TableQuestion } from "../src/index.ts";

const QUESTIONS: TableQuestion[] = [
  {
    text: "Height of the Eiffel Tower",
    unit: "metres",
    scale: "log",
    answer: 330,
    note: "With antennas",
  },
  {
    text: "Is the Seine longer than 1,000 km?",
    unit: "% yes",
    scale: "linear",
    answer: 0,
    note: "The Seine is 777 km long.",
  },
];

function table() {
  return new Table({
    seats: [
      { name: "You", kind: "human", rating: 800 },
      { name: "Ivy", kind: "bot", rating: 400, botId: "ivy" },
      { name: "Tess", kind: "bot", rating: 638, botId: "tess" },
      { name: "Dana", kind: "bot", rating: 841, botId: "dana" },
    ],
    questions: QUESTIONS,
    seconds: 45,
    seed: 5,
  });
}

/** Ticks the table through simulated time and returns every message it sent. */
function run(t: Table, from: number, to: number, sink: Outgoing[] = []) {
  for (let now = from; now <= to; now += 100) sink.push(...t.tick(now));
  return sink;
}
const ofType = <T extends TableMsg["type"]>(out: Outgoing[], type: T) =>
  out.map((o) => o.msg).filter((m): m is Extract<TableMsg, { type: T }> => m.type === type);

test("a table with bots runs every question and ends with standings", () => {
  const t = table();
  const out = [...t.start(0)];
  run(t, 100, 45_000, out);
  assert.equal(ofType(out, "question")[0]!.text, "Height of the Eiffel Tower");
  assert.ok(ofType(out, "book").length >= 10, "the bots keep quoting");
  assert.equal(ofType(out, "settled")[0]!.answer, 330);
  run(t, 45_100, 53_100, out);
  assert.equal(ofType(out, "question")[1]!.scale, "linear");
  run(t, 53_200, 99_000, out);
  assert.equal(t.over, true);
  const end = ofType(out, "match_end")[0]!;
  assert.equal(end.standings.length, 4);
  assert.equal(ofType(out, "settled")[1]!.note, "The Seine is 777 km long.");
  assert.ok(ofType(out, "trade").length >= 1, `${ofType(out, "trade").length} trades`);
});

test("nothing sent before a question settles contains its answer", () => {
  const t = table();
  const out = [...t.start(0)];
  run(t, 100, 44_900, out);
  out.push(...t.snapshot(0, 44_900).map((msg) => ({ to: 0, msg })));
  assert.equal(ofType(out, "settled").length, 0);
  for (const { msg } of out) {
    assert.ok(!("answer" in msg) && !("note" in msg) && !("source" in msg), msg.type);
  }
});

test("a player's order comes back in their own view and a bad one is rejected with its id", () => {
  const t = table();
  t.start(0);
  const out = t.command(0, { type: "place", side: "buy", price: 1.234, qty: 2 }, 500);
  const own = ofType(out, "own").at(-1)!;
  assert.deepEqual(
    own.orders.map((o) => [o.side, o.price, o.qty]),
    [["buy", 1.23, 2]],
  );
  assert.ok(out.some((o) => o.to === "all" && o.msg.type === "book"));
  const bad = t.command(0, { type: "place", side: "buy", price: -1, qty: 1 }, 600);
  assert.deepEqual(bad, [{ to: 0, msg: { type: "reject", reason: "bad_price" } }]);
});

test("when every human is ready the next question opens without waiting for the reveal", () => {
  const t = table();
  t.start(0);
  run(t, 100, 45_000);
  const out = t.command(0, { type: "ready" }, 45_200);
  assert.equal(ofType(out, "question")[0]!.index, 1);
});

test("a viewer joining mid-question gets the question, the book and their own account", () => {
  const t = table();
  t.start(0);
  run(t, 100, 20_000);
  const types = t.snapshot(0, 20_000).map((m) => m.type);
  assert.deepEqual(types.slice(0, 3), ["seats", "question", "book"]);
  assert.equal(types.at(-1), "own");
  assert.ok(!t.snapshot(null, 20_000).some((m) => m.type === "own"), "a spectator has no account");
});

test("the logged inputs replay to the same totals", () => {
  const t = table();
  t.start(0);
  t.command(0, { type: "place", side: "sell", price: 250, qty: 3 }, 300);
  run(t, 400, 99_000);
  assert.equal(t.over, true);
  assert.deepEqual(replay(t.match.config, t.inputs).match.totals, t.match.totals);
});

test("a table is abandoned once its only human leaves", () => {
  const t = table();
  t.start(0);
  assert.equal(t.abandoned, false);
  const out = t.command(0, { type: "leave" }, 1000);
  assert.equal(ofType(out, "seats")[0]!.seats[0]!.left, true);
  assert.equal(t.abandoned, true);
});

test("a multiple-choice question trades one contract per option and settles the right one at 100", () => {
  const t = new Table({
    seats: [
      { name: "You", kind: "human", rating: 800 },
      { name: "Sami", kind: "bot", rating: 753, botId: "sami" },
      { name: "Dana", kind: "bot", rating: 841, botId: "dana" },
      { name: "Oracle", kind: "bot", rating: 990, botId: "oracle" },
    ],
    questions: [
      {
        text: "The Seine is ____ km long",
        unit: "% yes",
        scale: "linear",
        options: ["540 km", "777 km", "1,100 km"],
        answer: 1,
      },
    ],
    seconds: 45,
    seed: 11,
  });
  const out = [...t.start(0)];
  const question = ofType(out, "question")[0]!;
  assert.deepEqual(question.options, ["540 km", "777 km", "1,100 km"]);
  assert.equal(JSON.stringify(out).includes('"answer"'), false, "no answer before settlement");
  // The opening sends one empty book and one empty account per option.
  assert.deepEqual(
    ofType(out, "book").map((m) => m.contract),
    [0, 1, 2],
  );
  assert.deepEqual(
    out
      .filter((o) => o.to === 0 && o.msg.type === "own")
      .map((o) => (o.msg as { contract?: number }).contract),
    [0, 1, 2],
  );

  // You offer the wrong option C at 1 and bid 99 for the right option B, and the bots trade.
  out.push(...t.command(0, { type: "place", side: "sell", price: 1, qty: 3, contract: 2 }, 100));
  out.push(...t.command(0, { type: "place", side: "buy", price: 99, qty: 3, contract: 1 }, 100));
  run(t, 200, 45_000, out);
  const trades = ofType(out, "trade");
  assert.ok(trades.some((m) => m.contract === 1) && trades.some((m) => m.contract === 2));
  assert.ok(trades.every((m) => m.contract !== undefined));

  const settled = ofType(out, "settled")[0]!;
  assert.equal(settled.answer, 1);
  const legs = settled.results[0]!.legs!;
  assert.equal(legs.length, 3);
  // Whatever you sold of C settles at 0 and whatever you bought of B at 100: neither can lose.
  assert.ok(legs[2]!.position <= 0 && legs[2]!.settlement >= 0);
  assert.ok(legs[1]!.position >= 0 && legs[1]!.settlement >= 0);
  assert.ok(Math.abs(settled.results.reduce((sum, r) => sum + r.total, 0)) < 1e-6);

  // The logged inputs rebuild the same match.
  const again = replay(t.match.config, t.inputs);
  assert.deepEqual(again.match.totals, t.match.totals);
});
