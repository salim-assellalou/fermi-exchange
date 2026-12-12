import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { mulberry32, simulateMatch } from "../../engine/src/index.ts";
import { BENCHMARKS, runTournament, toScript } from "../src/index.ts";
import { sandboxedEntry } from "../src/sandbox.ts";

const example = readFileSync(new URL("../../../bots/example-quoter.js", import.meta.url), "utf8");

test("the example bot loads in the sandbox, trades, and runs without errors", () => {
  const entry = sandboxedEntry("example-quoter", example);
  const seats = [entry, ...BENCHMARKS.slice(1, 4)].map((e, i) => ({
    bot: e.make(mulberry32(i + 1)),
    noise: e.noise,
  }));
  const { events, refusals } = simulateMatch({ seats, seed: 3 });
  assert.ok(events.some((e) => e.type === "fill" && (e.buyer === 0 || e.seller === 0)));
  assert.deepEqual(refusals, []);
  assert.equal(entry.errors?.(), 0);
});

test("a bot cannot reach the host: no process, no require, no imports, no code from strings", () => {
  const probe = (body: string) =>
    sandboxedEntry(
      "probe",
      `export default function () { let seen = "none"; return { onRound() { try { ${body} } catch (e) { seen = "blocked" } }, onTick() { return [{ kind: "place", side: "buy", price: seen === "blocked" ? 2 : 1, qty: 1 }]; } }; }`,
    );
  for (const body of [
    "seen = typeof process.env",
    "seen = typeof require('fs')",
    "seen = typeof fetch('http://example.com')",
    "seen = new Function('return 1')()",
    "seen = eval('1')",
    // The host's Function constructor must not be reachable through anything in scope.
    "seen = globalThis.constructor.constructor('return typeof process')()",
    "seen = Math.abs.constructor('return typeof process')()",
    "seen = Math.random.constructor('return typeof process')()",
    "seen = Object.getPrototypeOf(globalThis).constructor.constructor('return typeof process')()",
    "seen = (async () => {}).constructor('return typeof process')()",
  ]) {
    const bot = probe(body).make(() => 0.5);
    bot.onRound({ seat: 0, players: 2, seconds: 60, scale: "log", signal: 10, noise: 0.6 });
    const [command] = bot.onTick({
      timeLeft: 1,
      bids: [],
      asks: [],
      trades: [],
      position: 0,
      avgCost: null,
      realized: 0,
      orders: [],
    });
    assert.deepEqual(command, { kind: "place", side: "buy", price: 2, qty: 1 }, body);
  }
  assert.throws(
    () => toScript("import fs from 'fs'; export default function () {}"),
    /cannot import/,
  );
  assert.throws(() => toScript("function nothing() {}"), /export default/);
});

test("a bot that loops forever or throws loses that call, not the tournament", () => {
  const stuck = sandboxedEntry(
    "stuck",
    "export default function () { return { onRound() {}, onTick() { for (;;) {} } }; }",
  );
  const bot = stuck.make(() => 0.5);
  const started = Date.now();
  assert.deepEqual(
    bot.onTick({
      timeLeft: 1,
      bids: [],
      asks: [],
      trades: [],
      position: 0,
      avgCost: null,
      realized: 0,
      orders: [],
    }),
    [],
  );
  assert.ok(Date.now() - started < 1000);
  assert.equal(stuck.errors?.(), 1);
  assert.throws(() => sandboxedEntry("broken", "export default 42"), /failed to load/);
});

test("a seeded tournament is reproducible and ranks the benchmarks in their known order", () => {
  const run = () => runTournament({ entries: BENCHMARKS, tables: 400, seed: 11 });
  const ladder = run();
  assert.deepEqual(ladder, run());
  assert.deepEqual(
    ladder.rows.map((row) => row.id),
    ["oracle", "dana", "sami", "tess", "arno", "ivy"],
  );
  const oracle = ladder.rows[0]!;
  assert.ok(
    oracle.low <= oracle.rating && oracle.rating <= oracle.high && oracle.high - oracle.low < 300,
  );
  assert.equal(ladder.rows.at(-1)!.rating, 400);
});

test("Math.random inside a bot is seeded: the same seed gives the same numbers", () => {
  const source =
    "export default function () { return { onRound() {}, onTick() { return [{ kind: 'place', side: 'buy', price: 1 + Math.random(), qty: 1 }]; } }; }";
  const view = {
    timeLeft: 1,
    bids: [],
    asks: [],
    trades: [],
    position: 0,
    avgCost: null,
    realized: 0,
    orders: [],
  };
  const price = (seed: number) => {
    const [command] = sandboxedEntry("dice", source)
      .make(() => seed)
      .onTick(view);
    return command?.kind === "place" ? command.price : null;
  };
  assert.equal(price(0.25), price(0.25));
  assert.notEqual(price(0.25), price(0.75));
});
