import assert from "node:assert/strict";
import { test } from "node:test";
import { rate } from "../src/glicko2.ts";

test("the worked example from Glickman's Glicko-2 paper gives 1464.06, 151.52 and 0.05999", () => {
  const after = rate({ rating: 1500, deviation: 200, volatility: 0.06 }, [
    { rating: 1400, deviation: 30, score: 1 },
    { rating: 1550, deviation: 100, score: 0 },
    { rating: 1700, deviation: 300, score: 0 },
  ]);
  // The paper rounds intermediate values and prints 1464.06 and 0.05999; computed exactly they
  // are 1464.05 and 0.059996.
  assert.ok(Math.abs(after.rating - 1464.06) < 0.02, String(after.rating));
  assert.equal(after.deviation.toFixed(2), "151.52");
  assert.ok(Math.abs(after.volatility - 0.05999) < 1e-5, String(after.volatility));
});

test("a table of four moves a rating less than three separate games with the same results", () => {
  const player = { rating: 800, deviation: 100, volatility: 0.06 };
  const wins = [1, 1, 1].map((score) => ({ rating: 800, deviation: 0, score }));
  const asGames = rate(player, wins);
  const asTable = rate(
    player,
    wins.map((w) => ({ ...w, weight: 1 / 3 })),
  );
  assert.ok(asTable.rating > 800 && asTable.rating < asGames.rating);
});

test("a player who did not play only becomes less certain", () => {
  const after = rate({ rating: 900, deviation: 80, volatility: 0.06 }, []);
  assert.equal(after.rating, 900);
  assert.ok(after.deviation > 80);
});
