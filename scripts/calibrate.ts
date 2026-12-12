// Fits Elo ratings for the reference bots on the order-book engine from seeded simulated
// tables, with Ivy held at 400 and a naive baseline in the pool. Writes
// results/bot-ratings.json.
// Usage: npm run calibrate -- --tables=3000 --seats=4 --seed=20261202
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import {
  makeReferenceBot,
  mulberry32,
  NAIVE_BOT,
  pairScore,
  REFERENCE_BOTS,
  simulateMatch,
} from "../packages/engine/src/index.ts";

const args = Object.fromEntries(process.argv.slice(2).map((a) => a.replace(/^--/, "").split("=")));
const tables = Number(args.tables ?? 3000);
const seatsPerTable = Number(args.seats ?? 4);
const seed = Number(args.seed ?? 20261202);

const pool = [NAIVE_BOT, ...REFERENCE_BOTS];
const pick = mulberry32(seed);
const score = new Map<string, number>();
const count = new Map<string, number>();
let trades = 0;
let lots = 0;
let questions = 0;

for (let table = 0; table < tables; table++) {
  const defs = [...pool];
  for (let i = defs.length - 1; i > 0; i--) {
    const j = Math.floor(pick() * (i + 1));
    [defs[i], defs[j]] = [defs[j]!, defs[i]!];
  }
  const seated = defs.slice(0, seatsPerTable);
  const tableSeed = seed + 1 + table;
  const { match, events } = simulateMatch({
    seats: seated.map((def, i) => ({
      bot: makeReferenceBot(def, mulberry32(tableSeed * 31 + i)),
      noise: def.noise,
    })),
    seed: tableSeed,
  });
  for (const event of events) {
    if (event.type !== "fill") continue;
    trades++;
    lots += event.qty;
  }
  questions += match.config.questions;
  for (let a = 0; a < seatsPerTable; a++) {
    for (let b = 0; b < seatsPerTable; b++) {
      if (a === b) continue;
      const key = `${seated[a]!.id}|${seated[b]!.id}`;
      score.set(key, (score.get(key) ?? 0) + pairScore(match, a, b));
      count.set(key, (count.get(key) ?? 0) + 1);
    }
  }
}

// Gradient ascent on the Elo likelihood. Elo fixes only differences, so Ivy is held at 400.
const ids = pool.map((def) => def.id);
const rating = new Map(ids.map((id) => [id, 400]));
for (let step = 0; step < 20000; step++) {
  const gradient = new Map(ids.map((id) => [id, 0]));
  for (const [key, won] of score) {
    const [a, b] = key.split("|") as [string, string];
    const expected = 1 / (1 + 10 ** ((rating.get(b)! - rating.get(a)!) / 400));
    gradient.set(a, gradient.get(a)! + (won - count.get(key)! * expected) / tables);
  }
  for (const id of ids) if (id !== "ivy") rating.set(id, rating.get(id)! + 40 * gradient.get(id)!);
}

const pair = (a: string, b: string) =>
  Number((score.get(`${a}|${b}`)! / count.get(`${a}|${b}`)!).toFixed(3));
const engineDir = new URL("../packages/engine/src/", import.meta.url);
const sources = (readdirSync(engineDir, { recursive: true }) as string[])
  .filter((f) => f.endsWith(".ts"))
  .sort();
const tree = createHash("sha256");
for (const file of sources) tree.update(file).update(readFileSync(new URL(file, engineDir)));

const out = {
  schema_version: 1,
  engine: "packages/engine (order book)",
  run_date: new Date().toISOString().slice(0, 10),
  node: process.version,
  seed,
  tables,
  seats_per_table: seatsPerTable,
  questions_per_match: 5,
  seconds_per_question: 60,
  per_question: {
    trades: Number((trades / questions).toFixed(2)),
    lots: Number((lots / questions).toFixed(2)),
  },
  sha256_engine_sources: tree.digest("hex"),
  ratings: Object.fromEntries(ids.map((id) => [id, Math.round(rating.get(id)!)])),
  score_vs_naive: Object.fromEntries(REFERENCE_BOTS.map((def) => [def.id, pair(def.id, "naive")])),
  score_vs_next_weaker: Object.fromEntries(
    REFERENCE_BOTS.slice(1).map((def, i) => [def.id, pair(def.id, REFERENCE_BOTS[i]!.id)]),
  ),
};
writeFileSync(
  new URL("../results/bot-ratings.json", import.meta.url),
  `${JSON.stringify(out, null, 2)}\n`,
);
console.log(JSON.stringify(out.ratings), out.per_question);
