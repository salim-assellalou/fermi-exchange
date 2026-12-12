// Tests for the server's defences: table limits, storage, sign-in limits, replays and ratings.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { DEFAULT_CONFIG } from "../../engine/src/index.ts";
import { clientAddress } from "../src/app.ts";
import { NEW_PLAYER } from "../src/glicko2.ts";
import { Store } from "../src/store.ts";
import { Vault } from "../src/vault.ts";
import { Client, startServer } from "./helpers.ts";

const PRIVATE_BANK = [1, 2, 3, 4, 5, 6].map((n) => ({
  id: `secret-${n}`,
  text: `Secret question ${n}`,
  unit: "things",
  answer: 100 * n,
}));
const bankFile = join(mkdtempSync(join(tmpdir(), "fermi-exchange-bank-")), "bank.json");
writeFileSync(bankFile, JSON.stringify(PRIVATE_BANK));

let server: Awaited<ReturnType<typeof startServer>>;
before(async () => {
  server = await startServer({ vault: new Vault(bankFile), keepFinishedMs: 300, guestIdleMs: 200 });
});
after(() => server.app.close());
const connect = () => new Client(server.url);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

test("a host has one table at a time", async () => {
  const host = connect();
  await host.open({ name: "Host" });
  const first = await host.ask({ type: "create_table", seconds: 1, bots: ["tess"] }, "table");
  const from = host.mark();
  host.send({ type: "create_table", seconds: 1, bots: ["tess", "sami"] });
  // The first table closes (the host is told it is gone), then the second opens.
  const second = await host.next("table", (m) => m.table !== null, from);
  // Opening the second closed the first: the lobby lists one table from this host.
  const lobby = await host.next("lobby", (m) => m.tables.some((t) => t.id === second.table!.id));
  assert.equal(lobby.tables.filter((t) => t.host === "Host").length, 1);
  assert.notEqual(first.table!.id, second.table!.id);
  host.close();
});

test("an old finished table closing does not take a player out of the match they are in now", async () => {
  const c = connect();
  await c.open({ name: "Regular" });
  c.send({ type: "create_table", seconds: 1, bots: ["tess"], start: true });
  await c.next("match_end");
  // Straight into a second, longer match; the first table is dropped 0.3 s after it ended.
  const from = c.mark();
  c.send({ type: "create_table", seconds: 60, bots: ["tess"], start: true });
  await c.next("question", () => true, from);
  await sleep(600);
  const mark = c.mark();
  c.send({ type: "place", side: "buy", price: 1, qty: 1 });
  const own = await c.next("own", (m) => m.orders.length === 1, mark);
  assert.equal(own.orders[0]!.price, 1);
  assert.equal(
    c.inbox.slice(mark).some((m) => m.type === "error"),
    false,
  );
  c.send({ type: "leave" });
  c.close();
});

test("a second hello on one connection is refused", async () => {
  const c = connect();
  const welcome = await c.open({ name: "Once" });
  const reply = await c.ask({ type: "hello", name: "Twice" }, "error");
  assert.match(reply.message, /Already signed in/);
  const renamed = await c.ask({ type: "rename", name: "Still me" }, "profile");
  assert.equal(renamed.player.id, welcome.player.id);
  c.close();
});

test("a guest who only connects is not written to disk and is forgotten once idle", async () => {
  const c = connect();
  const welcome = await c.open({ name: "Drive-by" });
  await sleep(100);
  const saved = () => {
    try {
      return readFileSync(join(server.dataDir, "players.json"), "utf8");
    } catch {
      return "[]";
    }
  };
  assert.equal(saved().includes(welcome.player.id), false);
  c.close();
  // Gone for longer than the idle limit of 0.2 s: the token no longer names anyone.
  await sleep(700);
  const back = connect();
  assert.notEqual((await back.open({ token: welcome.token })).player.id, welcome.player.id);
  back.close();
});

test("a guest who has played is kept, on disk too", async () => {
  const c = connect();
  const welcome = await c.open({ name: "Player" });
  c.send({ type: "create_table", seconds: 1, bots: ["tess"], start: true });
  await c.next("match_end");
  await c.next("rated");
  c.close();
  await sleep(700);
  assert.ok(readFileSync(join(server.dataDir, "players.json"), "utf8").includes(welcome.player.id));
  const back = connect();
  assert.equal((await back.open({ token: welcome.token })).player.id, welcome.player.id);
  back.close();
});

test("a replay is shown only to those who played the match", async () => {
  const a = connect();
  await a.open({ name: "Played" });
  a.send({ type: "create_table", seconds: 1, bots: ["tess"], start: true });
  const table = await a.next("table", (m) => m.table?.phase === "playing");
  await a.next("match_end");
  const mine = await a.ask({ type: "get_replay", match: table.table!.id }, "replay");
  assert.equal(mine.replay.id, table.table!.id);
  const other = connect();
  await other.open({ name: "Curious" });
  const refused = await other.ask({ type: "get_replay", match: table.table!.id }, "error");
  assert.match(refused.message, /No finished match/);
  a.close();
  other.close();
});

test("private and public tables both draw from the server's bank", async () => {
  const c = connect();
  await c.open({ name: "Prober" });
  c.send({ type: "create_table", seconds: 1, bots: ["tess"], private: true, start: true });
  const unrated = await c.next("question");
  assert.match(unrated.text, /^Secret question \d$/);
  await c.next("match_end");
  const from = c.mark();
  c.send({ type: "create_table", seconds: 1, bots: ["tess"], start: true });
  const rated = await c.next("question", () => true, from);
  assert.match(rated.text, /^Secret question \d$/);
  await c.next("match_end", () => true, from);
  c.close();
});

test("a win over someone who left without trading moves no rating", async () => {
  const main = connect();
  const feeder = connect();
  const [wm] = await Promise.all([main.open({ name: "Main" }), feeder.open({ name: "Feeder" })]);
  const opened = await main.ask({ type: "create_table", seconds: 1, bots: [] }, "table");
  feeder.send({ type: "join", table: opened.table!.id });
  await main.next("table", (m) => m.table?.seatList.length === 2);
  main.send({ type: "start" });
  await feeder.next("question");
  feeder.send({ type: "leave" });
  await main.next("match_end");
  const rated = await main.next("rated");
  assert.equal(rated.after, rated.before);
  assert.equal(rated.before, wm.player.rating);
  main.close();
  feeder.close();
});

test("wrong table codes are limited to twenty a minute per connection", async () => {
  const c = connect();
  await c.open({ name: "Sweeper" });
  let last = "";
  for (let i = 0; i < 22; i++) {
    last = (await c.ask({ type: "join", table: `ZZZ${"ABCDEFGHJKLMNPQRSTUVWXYZ"[i]}` }, "error"))
      .message;
  }
  assert.match(last, /Too many wrong codes/);
  c.close();
});

test("the queue state is sent on every sign-in, so a reconnect clears a stale wait", async () => {
  const c = connect();
  const welcome = await c.open({ name: "Waiter" });
  await c.ask({ type: "queue", seconds: 60 }, "queue");
  c.close();
  await sleep(100);
  const back = connect();
  await back.open({ token: welcome.token });
  assert.equal((await back.next("queue")).waiting, null);
  back.close();
});

test("more than thirty password requests from one address in the window are refused", async () => {
  const flooded = await startServer();
  const c = new Client(flooded.url);
  await c.open();
  let refused = "";
  for (let i = 0; i < 31; i++) {
    // Names that are free and passwords that are fine: each of these reaches the limiter.
    const before = c.mark();
    c.send({ type: "login", username: `nobody_${i}`, password: "some password" });
    const reply = await c.next("error", () => true, before);
    refused = reply.message;
    if (/Too many/.test(refused)) break;
  }
  assert.match(refused, /Too many/);
  c.close();
  await flooded.app.close();
});

test("behind a trusted proxy the address is the last forwarded hop, not one the client sent", () => {
  assert.equal(clientAddress("6.6.6.6, 203.0.113.9", "10.0.0.1"), "203.0.113.9");
  assert.equal(clientAddress(["6.6.6.6", "203.0.113.9"], "10.0.0.1"), "203.0.113.9");
  assert.equal(clientAddress(undefined, "10.0.0.1"), "10.0.0.1");
  assert.equal(clientAddress("", undefined), "unknown");
});

test("a damaged players file stops the store from loading; one missing match is skipped", () => {
  const dir = mkdtempSync(join(tmpdir(), "fermi-exchange-store-"));
  const store = new Store(dir);
  store.addPlayer({ id: "p1", token: "t1", name: "Ann", ...NEW_PLAYER, games: 2, wins: 1 });
  const match = (id: string) => ({
    id,
    endedAt: 1,
    seconds: 60,
    rated: false,
    config: { ...DEFAULT_CONFIG, players: 1 },
    seats: [],
    players: ["p1"],
    questions: [],
    inputs: [],
    totals: [0],
    standings: [0],
    ratings: [null],
  });
  store.addMatch(match("m1"));
  store.addMatch(match("m2"));
  // A match file lost: the other match and the player still load.
  writeFileSync(join(dir, "matches", "m1.json"), "{ not json");
  const reloaded = new Store(dir);
  assert.equal(reloaded.player("p1")?.name, "Ann");
  assert.deepEqual(
    reloaded.allMatches().map((m) => m.id),
    ["m2"],
  );
  // The players file cut short: refusing to start beats overwriting every account.
  writeFileSync(join(dir, "players.json"), '[{"id":"p1","tok');
  assert.throws(() => new Store(dir), /damaged/);
  // No directory content at all is a fresh start.
  const fresh = join(dir, "fresh");
  mkdirSync(fresh);
  assert.deepEqual(new Store(fresh).allPlayers(), []);
});

test("an empty bank and a question with the same option twice are refused", () => {
  const empty = join(mkdtempSync(join(tmpdir(), "fermi-exchange-bank-")), "bank.json");
  writeFileSync(empty, "[]");
  assert.throws(() => new Vault(empty), /empty/);
  const repeated = join(dirname(empty), "repeated.json");
  writeFileSync(
    repeated,
    JSON.stringify([
      { id: "capital-x", text: "Pick", unit: "", options: ["a", "b", "a"], answer: 1 },
    ]),
  );
  assert.throws(() => new Vault(repeated), /bad question/);
});
