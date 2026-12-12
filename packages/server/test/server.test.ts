import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { mulberry32, replay } from "../../engine/src/index.ts";
import type { ClientMsg, ServerMsg } from "../../protocol/src/index.ts";
import { createApp } from "../src/app.ts";
import { Store } from "../src/store.ts";
import { Vault } from "../src/vault.ts";

// A real server on a free port, with one-second questions so a whole match takes seconds.
const dataDir = mkdtempSync(join(tmpdir(), "fermi-exchange-"));
const app = createApp({
  store: new Store(dataDir),
  vault: new Vault(),
  allowedSeconds: [1, 60],
  questionsPerMatch: 2,
  revealMs: 100,
  tickMs: 20,
});
let url = "";
before(async () => {
  await new Promise<void>((resolve) => app.server.listen(0, resolve));
  url = `ws://localhost:${(app.server.address() as AddressInfo).port}/ws`;
});
after(() => app.close());

type Of<T extends ServerMsg["type"]> = Extract<ServerMsg, { type: T }>;

/** A test client over a real WebSocket that keeps everything it receives. */
class Client {
  ws: WebSocket;
  inbox: ServerMsg[] = [];
  private waiters: (() => void)[] = [];

  constructor() {
    this.ws = new WebSocket(url);
    this.ws.addEventListener("message", (e) => {
      this.inbox.push(JSON.parse(String(e.data)));
      for (const wake of this.waiters.splice(0)) wake();
    });
  }
  async open(hello: Partial<Of<"welcome">> & { name?: string } = {}) {
    await new Promise((resolve) => this.ws.addEventListener("open", resolve, { once: true }));
    this.send({ type: "hello", token: hello.token, name: hello.name });
    return this.next("welcome");
  }
  send(msg: ClientMsg | Record<string, unknown>) {
    this.ws.send(JSON.stringify(msg));
  }
  /** Waits for the next message of a type that satisfies `where`, from `from` onwards. */
  async next<T extends ServerMsg["type"]>(
    type: T,
    where: (m: Of<T>) => boolean = () => true,
    from = 0,
  ) {
    const deadline = Date.now() + 8000;
    for (;;) {
      const hit = this.inbox
        .slice(from)
        .find((m): m is Of<T> => m.type === type && where(m as Of<T>));
      if (hit) return hit;
      if (Date.now() > deadline)
        throw new Error(`no ${type} within 8 s; got ${this.inbox.map((m) => m.type)}`);
      await new Promise<void>((resolve) => {
        this.waiters.push(resolve);
        setTimeout(resolve, 200);
      });
    }
  }
  close() {
    this.ws.close();
  }
}

test("a guest keeps the same account when they come back with their token", async () => {
  const first = new Client();
  const welcome = await first.open({ name: "  Ada\u0000  Lovelace  " });
  assert.equal(welcome.player.name, "Ada Lovelace");
  assert.equal(welcome.player.rating, 800);
  first.close();
  const second = new Client();
  assert.equal((await second.open({ token: welcome.token })).player.id, welcome.player.id);
  second.close();
});

test("two players and a bot play a rated match; answers arrive only at settlement", async () => {
  const a = new Client();
  const b = new Client();
  const [wa, wb] = await Promise.all([a.open({ name: "Ann" }), b.open({ name: "Bob" })]);
  a.send({ type: "create_table", seconds: 1, bots: ["tess"] });
  const listed = await b.next("lobby", (m) => m.tables.length > 0);
  assert.deepEqual(
    [listed.tables[0]!.host, listed.tables[0]!.seats, listed.tables[0]!.rated],
    ["Ann", 2, true],
  );
  b.send({ type: "join", table: listed.tables[0]!.id });
  await a.next("table", (m) => m.table?.seatList.length === 3);
  const bobSeat = (await b.next("table", (m) => m.table?.seat !== null)).table!.seat!;
  b.send({ type: "start" });
  assert.equal((await b.next("error")).message, "Only the host can start the table.");
  a.send({ type: "start" });

  const q = await a.next("question");
  assert.equal(q.total, 2);
  a.send({ type: "place", side: "sell", price: 50, qty: 2 });
  b.send({ type: "place", side: "buy", price: 1e9, qty: 2 });
  const trade = await b.next("trade", (m) => m.buyer === bobSeat);
  assert.ok(trade.qty >= 1);
  const own = await b.next("own", (m) => m.position > 0);
  assert.ok(own.position >= 1 && own.realized === 0);

  const end = await a.next("match_end");
  assert.equal(end.standings.length, 3);
  for (const client of [a, b]) {
    const firstSettled = client.inbox.findIndex((m) => m.type === "settled");
    assert.ok(firstSettled > 0);
    assert.ok(!JSON.stringify(client.inbox.slice(0, firstSettled)).includes('"answer"'));
  }
  const [ra, rb] = await Promise.all([a.next("rated"), b.next("rated")]);
  assert.equal(ra.before, 800);
  assert.notEqual(ra.after, 800);
  assert.notEqual(rb.after, 800);
  assert.equal((await a.next("profile", (m) => m.player.games === 1)).player.id, wa.player.id);

  a.send({ type: "get_history" });
  const history = await a.next("history");
  assert.equal(history.matches.length, 1);
  assert.equal(history.matches[0]!.ratingAfter, ra.after);
  a.send({ type: "get_replay", match: history.matches[0]!.id });
  const { replay: data } = await a.next("replay");
  assert.deepEqual(replay(data.config, data.inputs).match.totals, end.totals);
  assert.equal(data.questions.length, 2);

  b.send({ type: "get_leaderboard" });
  const board = await b.next("leaderboard");
  assert.ok(board.rows.some((row) => row.id === wb.player.id));
  a.close();
  b.close();
});

test("a player who reconnects mid-match gets the table and the open question again", async () => {
  const a = new Client();
  const welcome = await a.open({ name: "Cy" });
  a.send({ type: "create_table", seconds: 60, bots: ["dana", "ivy"] });
  await a.next("table");
  a.send({ type: "start" });
  const q = await a.next("question");
  a.send({ type: "place", side: "buy", price: 0.001, qty: 3 });
  await a.next("own", (m) => m.orders.length === 1);
  a.close();

  const again = new Client();
  await again.open({ token: welcome.token });
  assert.equal((await again.next("table")).table?.phase, "playing");
  assert.equal((await again.next("question")).text, q.text);
  assert.equal((await again.next("own")).orders[0]!.qty, 3);
  again.send({ type: "leave" });
  const rated = await again.next("rated");
  assert.ok(
    rated.after < rated.before,
    "leaving a rated match counts as a loss to everyone still in",
  );
  again.close();
});

test("a private table is joined by code, is not listed and is unrated", async () => {
  const host = new Client();
  const guest = new Client();
  await Promise.all([host.open({ name: "Host" }), guest.open({ name: "Guest" })]);
  host.send({ type: "create_table", seconds: 1, bots: [], private: true, maxSeats: 12 });
  const made = await host.next("table");
  assert.deepEqual([made.table!.rated, made.table!.seat, made.table!.isHost], [false, 0, true]);
  assert.ok(
    !guest.inbox.some((m) => m.type === "lobby" && m.tables.length > 0),
    "private tables are not listed",
  );
  guest.send({ type: "join", table: made.table!.code.toLowerCase() });
  await guest.next("table", (m) => m.table?.seat === 1);
  host.send({ type: "add_bot", bot: "sami" });
  host.send({ type: "start" });
  await guest.next("settled");
  await guest.next("match_end");
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.ok(!guest.inbox.some((m) => m.type === "rated"));
  host.close();
  guest.close();
});

test("a table created with start begins at once; alone, it stays in the lobby with an error", async () => {
  const solo = new Client();
  await solo.open({ name: "Solo" });
  solo.send({ type: "create_table", seconds: 1, bots: ["arno", "sami"], start: true });
  const question = await solo.next("question");
  assert.equal(question.index, 0);
  assert.equal((await solo.next("table", (m) => m.table?.phase === "playing")).table?.seat, 0);
  await solo.next("match_end");
  solo.close();

  const alone = new Client();
  await alone.open({ name: "Alone" });
  alone.send({ type: "create_table", seconds: 1, bots: [], start: true });
  assert.match((await alone.next("error")).message, /two seats/);
  assert.equal((await alone.next("table", (m) => m.table !== null)).table?.phase, "lobby");
  alone.close();
});

test("the built client is served with types a browser accepts, index.html for app routes", async () => {
  const clientDir = mkdtempSync(join(tmpdir(), "fermi-exchange-client-"));
  mkdirSync(join(clientDir, "assets"));
  writeFileSync(join(clientDir, "index.html"), "<title>Fermi Exchange</title>");
  writeFileSync(join(clientDir, "assets", "worker.mjs"), "export {};");
  writeFileSync(join(clientDir, "assets", "app.js"), "export {};");
  const served = createApp({ store: new Store(null), vault: new Vault(), clientDir });
  await new Promise<void>((resolve) => served.server.listen(0, resolve));
  const base = `http://localhost:${(served.server.address() as AddressInfo).port}`;
  const type = async (path: string) => (await fetch(base + path)).headers.get("content-type");
  assert.equal(await type("/assets/worker.mjs"), "text/javascript");
  assert.equal(await type("/assets/app.js"), "text/javascript");
  assert.equal(await type("/"), "text/html; charset=utf-8");
  assert.equal(
    await (await fetch(`${base}/some/app/route`)).text(),
    "<title>Fermi Exchange</title>",
  );
  assert.equal((await fetch(`${base}/assets/missing.js`)).status, 404);
  await served.close();
});

test("a malformed url gets 400 and the server keeps answering", async () => {
  const http = url.replace("ws://", "http://").replace("/ws", "");
  assert.equal((await fetch(`${http}/%E0%A4%A`)).status, 400);
  assert.equal(await (await fetch(`${http}/healthz`)).text(), "ok");
});

test("malformed input gets an error and never crashes the server", async () => {
  const c = new Client();
  await c.open();
  c.ws.send("not json");
  assert.equal((await c.next("error")).message, "Messages must be JSON.");
  const sent = c.inbox.length;
  c.send({ type: "place", side: "buy", price: 10, qty: 1 });
  assert.equal((await c.next("error", () => true, sent)).message, "You are not at a table.");
  c.send({ type: "create_table", seconds: 7, bots: [] });
  await c.next("error", (m) => m.message === "That time control is not offered.");
  c.send({ type: "create_table", seconds: 60, bots: ["nobody"] });
  await c.next("error", (m) => m.message === "Those bots do not fit.");
  c.close();
});

test("a client that floods the server is told to slow down", async () => {
  const c = new Client();
  await c.open();
  for (let i = 0; i < 200; i++) c.send({ type: "get_leaderboard" });
  await c.next("error", (m) => m.message === "Too many messages. Slow down.");
  c.close();
});

test("random malformed messages and an oversized frame never take the server down", async () => {
  // Its own server, with the rate limit lifted so the junk reaches the handlers.
  const fuzzed = createApp({
    store: new Store(mkdtempSync(join(tmpdir(), "fermi-exchange-fuzz-"))),
    vault: new Vault(),
    allowedSeconds: [1],
    revealMs: 50,
    tickMs: 20,
    messagesPerSecond: 1e6,
  });
  await new Promise<void>((resolve) => fuzzed.server.listen(0, resolve));
  const port = (fuzzed.server.address() as AddressInfo).port;
  const random = mulberry32(99);
  const junk = [null, 0, -1, 1e300, "", "x", "__proto__", [], {}, [1], true, "tess", 1, "buy"];
  const values = junk;
  const types = ["hello", "rename", "create_table", "join", "add_bot", "start", "place", "cancel"];
  types.push("cancel_all", "ready", "leave", "get_leaderboard", "get_history", "get_replay");
  const fields = ["token", "name", "seconds", "bots", "private", "maxSeats", "category"];
  fields.push("start", "table", "bot", "side", "price", "qty", "orderId", "match");
  const pick = <T>(from: T[]) => from[Math.floor(random() * from.length)];

  for (let client = 0; client < 4; client++) {
    const ws = new WebSocket(`ws://localhost:${port}/ws`);
    await new Promise((resolve) => ws.addEventListener("open", resolve, { once: true }));
    ws.send(JSON.stringify({ type: "hello", name: `Fuzz ${client}` }));
    // Half of them sit at a running table, so trading commands reach the engine too.
    if (client % 2 === 0) {
      ws.send(JSON.stringify({ type: "create_table", seconds: 1, bots: ["tess"], start: true }));
    }
    for (let i = 0; i < 1500; i++) {
      const msg: Record<string, unknown> = { type: pick(types) };
      for (const field of fields) if (random() < 0.35) msg[field] = pick(values);
      ws.send(random() < 0.05 ? "not json" : JSON.stringify(msg));
      if (i % 100 === 0) await new Promise((resolve) => setTimeout(resolve, 20));
    }
    if (client === 3) ws.send("x".repeat(100_000));
    await new Promise((resolve) => setTimeout(resolve, 100));
    ws.close();
  }
  const health = await fetch(`http://localhost:${port}/healthz`);
  assert.equal(await health.text(), "ok");
  await fuzzed.close();
});
