import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("../src/cli.ts", import.meta.url));
const example = fileURLToPath(new URL("../../../bots/example-quoter.js", import.meta.url));
const run = (...args: string[]) =>
  spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });

test("the league cli ranks submitted bots with the benchmarks and writes a versioned ladder", () => {
  const dir = mkdtempSync(join(tmpdir(), "fermi-league-"));
  writeFileSync(join(dir, "my-bot.js"), readFileSync(example));
  const out = join(dir, "out", "ladder.json");
  const result = run("--bots", dir, "--tables", "12", "--seed", "7", "--out", out);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /1 submitted, 6 benchmarks, 12 tables/);
  const ladder = JSON.parse(readFileSync(out, "utf8"));
  assert.equal(ladder.schema_version, 1);
  assert.deepEqual([ladder.seed, ladder.tables, ladder.rows.length], [7, 12, 7]);
  const mine = ladder.rows.find((r: { id: string }) => r.id === "my-bot");
  assert.deepEqual([mine.benchmark, mine.errors], [false, 0]);
  assert.equal(ladder.rows.find((r: { id: string }) => r.id === "ivy").rating, 400);
});

test("the league cli refuses a bot that does not load and a bot named after a benchmark", () => {
  const broken = mkdtempSync(join(tmpdir(), "fermi-league-"));
  writeFileSync(join(broken, "broken.js"), "export default function createBot() { return nope; }");
  const failed = run("--bots", broken, "--tables", "2");
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /bots\/broken\.js failed to load/);

  const clash = mkdtempSync(join(tmpdir(), "fermi-league-"));
  writeFileSync(join(clash, "oracle.js"), readFileSync(example));
  assert.equal(run("--bots", clash, "--tables", "2").status, 1);
  assert.equal(run("--tables", "many").status, 2);
});

test("a bot that loops forever, in a call or in a promise callback, is benched and the league finishes", () => {
  // Run through the command line, as the league workflow does: the loop is cut off at the
  // time limit, and after three failed calls at a table the bot is not called again there.
  const dir = mkdtempSync(join(tmpdir(), "fermi-league-"));
  writeFileSync(
    join(dir, "spinner.js"),
    "export default function () { return { onRound() {}, onTick() { Promise.resolve().then(() => { for (;;) {} }); return []; } }; }",
  );
  writeFileSync(
    join(dir, "looper.js"),
    "export default function () { return { onRound() {}, onTick() { for (;;) {} } }; }",
  );
  const result = run("--bots", dir, "--tables", "8", "--seed", "5");
  assert.equal(result.status, 0, result.stderr);
  const failed = (name: string) =>
    Number(result.stdout.match(new RegExp(`${name}.*?(\\d+) failed calls`))?.[1] ?? 0);
  // Every table either of them sat at cost it exactly three failed calls.
  for (const name of ["spinner", "looper"]) {
    assert.ok(failed(name) >= 3 && failed(name) % 3 === 0, `${name}: ${result.stdout}`);
  }
});
