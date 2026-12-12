import assert from "node:assert/strict";
import { test } from "node:test";
import { bandOf, formGroups, MATCHMAKING, nearestBots } from "../src/matchmaking.ts";

const ids = (groups: { id: string }[][]) => groups.map((group) => group.map((w) => w.id));

test("the accepted rating band starts at 100, widens by 50 every 5 s and stops at 400", () => {
  assert.equal(bandOf(0, MATCHMAKING), 100);
  assert.equal(bandOf(4999, MATCHMAKING), 100);
  assert.equal(bandOf(5000, MATCHMAKING), 150);
  assert.equal(bandOf(12_000, MATCHMAKING), 200);
  assert.equal(bandOf(10 * 60_000, MATCHMAKING), 400);
});

test("four players inside the band sit down at once", () => {
  const queue = [
    { id: "a", rating: 800, since: 0 },
    { id: "b", rating: 860, since: 10 },
    { id: "c", rating: 750, since: 20 },
    { id: "d", rating: 900, since: 30 },
  ];
  assert.deepEqual(ids(formGroups(queue, 40)), [["a", "c", "b", "d"]]);
});

test("two players wait 5 s for more company, then start as a pair", () => {
  const queue = [
    { id: "a", rating: 800, since: 0 },
    { id: "b", rating: 850, since: 1000 },
  ];
  assert.deepEqual(formGroups(queue, 4999), []);
  assert.deepEqual(ids(formGroups(queue, 5000)), [["a", "b"]]);
});

test("a player far outside the band is not matched until the band has widened", () => {
  const queue = [
    { id: "a", rating: 800, since: 0 },
    { id: "far", rating: 1050, since: 0 },
  ];
  // 250 apart: outside 100, 150 and 200; inside 250, reached after 15 s of waiting.
  assert.deepEqual(formGroups(queue, 9000), []);
  const at15 = formGroups(queue, 15_000);
  assert.deepEqual(ids(at15), [["a", "far"]]);
});

test("someone nobody matches is seated alone after 15 s", () => {
  const queue = [
    { id: "a", rating: 800, since: 0 },
    { id: "elite", rating: 1900, since: 12_000 },
  ];
  assert.deepEqual(formGroups(queue, 14_999), []);
  assert.deepEqual(ids(formGroups(queue, 15_000)), [["a"]]);
});

test("the longest wait picks first and takes the closest ratings; the rest keep waiting", () => {
  const queue = [
    { id: "old", rating: 800, since: 0 },
    { id: "n1", rating: 810, since: 100 },
    { id: "n2", rating: 790, since: 200 },
    { id: "n3", rating: 830, since: 300 },
    { id: "n4", rating: 880, since: 400 },
    { id: "n5", rating: 1500, since: 500 },
  ];
  const groups = formGroups(queue, 1000);
  assert.deepEqual(ids(groups), [["old", "n1", "n2", "n3"]]);
});

test("empty seats go to the bots rated closest to the players", () => {
  assert.deepEqual(
    nearestBots(800, 3).map((bot) => bot.id),
    ["dana", "sami", "oracle"],
  );
  assert.deepEqual(
    nearestBots(450, 2).map((bot) => bot.id),
    ["arno", "ivy"],
  );
  assert.deepEqual(nearestBots(800, 0), []);
});
