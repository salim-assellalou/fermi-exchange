import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { DEFAULT_CONFIG } from "../../engine/src/index.ts";
import { NEW_PLAYER } from "../src/glicko2.ts";
import { Store } from "../src/store.ts";

test("the report lists flagged matches and one-way pairs from the stored matches", () => {
  const dir = mkdtempSync(join(tmpdir(), "fermi-exchange-report-"));
  const store = new Store(dir);
  const person = (id: string, name: string) => {
    store.addPlayer({ id, token: `t-${id}`, name, ...NEW_PLAYER, games: 3, wins: 0 });
  };
  person("p1", "Feeder");
  person("p2", "Taker");
  const pair = { a: 0, b: 1, lots: 6, farLots: 6, unpricedLots: 0, shareA: 1, shareB: 1 };
  for (const [i, transfer] of [-400, -350, -500].entries()) {
    store.addMatch({
      id: `m${i}`,
      endedAt: Date.UTC(2026, 11, 2, 12, i),
      seconds: 60,
      rated: true,
      config: { ...DEFAULT_CONFIG, players: 2 },
      seats: [],
      players: ["p1", "p2"],
      questions: [],
      inputs: [],
      totals: [transfer, -transfer],
      standings: [1, 0],
      ratings: [null, null],
      pairs: [{ ...pair, transfer, flagged: i === 0 }],
    });
  }
  const cli = fileURLToPath(new URL("../src/report.ts", import.meta.url));
  const out = spawnSync(process.execPath, [cli, dir], {
    encoding: "utf8",
  });
  assert.equal(out.status, 0, out.stderr);
  assert.match(out.stdout, /3 matches in .*, 3 rated/);
  assert.match(
    out.stdout,
    /Flagged matches: 1\n.*m0 {2}Taker gained 400 from Feeder: 6 lots between them, 6 far/,
  );
  assert.match(out.stdout, /One-way pairs: 1\n {2}Taker gained 1250 from Feeder over 3 matches/);
});
