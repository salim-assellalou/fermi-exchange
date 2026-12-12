// Runs the algo league: every bot in bots/ against the benchmark bots, on a fixed seed.
//   node packages/league/src/cli.ts [--bots bots] [--tables 600] [--seed 20261202] [--out file]
// Prints the ladder and, with --out, writes it as JSON for the web client's leaderboard.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { parseArgs } from "node:util";
import { BENCHMARKS } from "./entries.ts";
import { sandboxedEntry } from "./sandbox.ts";
import { type Entry, runTournament } from "./tournament.ts";

const { values } = parseArgs({
  options: {
    bots: { type: "string", default: "bots" },
    tables: { type: "string", default: "600" },
    seed: { type: "string", default: "20261202" },
    out: { type: "string" },
  },
});
const tables = Number(values.tables);
const seed = Number(values.seed);
if (!Number.isInteger(tables) || tables < 1 || !Number.isInteger(seed)) {
  console.error("--tables and --seed must be whole numbers");
  process.exit(2);
}

const files = readdirSync(values.bots)
  .filter((f) => f.endsWith(".js"))
  .sort();
const entries: Entry[] = [];
const taken = new Set(BENCHMARKS.map((b) => b.id));
for (const file of files) {
  const id = basename(file, ".js");
  if (!/^[a-z0-9][a-z0-9-]{1,30}$/.test(id) || taken.has(id)) {
    console.error(`${file}: name a bot with 2 to 31 lowercase letters, digits or dashes,`);
    console.error("and not after a benchmark bot");
    process.exit(1);
  }
  try {
    entries.push(sandboxedEntry(id, readFileSync(join(values.bots, file), "utf8")));
  } catch (error) {
    console.error(String((error as Error).message));
    process.exit(1);
  }
}

const started = Date.now();
const ladder = runTournament({ entries: [...entries, ...BENCHMARKS], tables, seed });
const seconds = ((Date.now() - started) / 1000).toFixed(1);

const pad = (text: string | number, width: number) => String(text).padStart(width);
console.log(`${files.length} submitted, ${BENCHMARKS.length} benchmarks, ${tables} tables of`);
console.log(`${ladder.seats}, seed ${seed}, ${seconds} s`);
console.log(`${"bot".padEnd(22)}${pad("rating", 7)}${pad("95% range", 12)}${pad("score", 7)}`);
for (const row of ladder.rows) {
  const name = `${row.name}${row.benchmark ? " *" : ""}`.padEnd(22);
  const range = pad(`${row.low}-${row.high}`, 12);
  const errors = row.errors ? `  ${row.errors} failed calls` : "";
  console.log(`${name}${pad(row.rating, 7)}${range}${pad(row.score.toFixed(3), 7)}${errors}`);
}
console.log("* benchmark bot. Ivy is held at 400.");

if (values.out) {
  mkdirSync(dirname(values.out), { recursive: true });
  const record = {
    schema_version: 1,
    date: new Date().toISOString().slice(0, 10),
    ...ladder,
  };
  writeFileSync(values.out, `${JSON.stringify(record, null, 2)}\n`);
  console.log(`wrote ${values.out}`);
}
