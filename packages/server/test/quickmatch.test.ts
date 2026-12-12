import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client, startServer } from "./helpers.ts";

let server: Awaited<ReturnType<typeof startServer>>;
before(async () => {
  // Short waits: a pair starts after 0.1 s, a lone player after 0.4 s.
  server = await startServer({ matchmaking: { startAfterMs: 100, aloneAfterMs: 400 } });
});
after(() => server.app.close());
const connect = () => new Client(server.url);

test("two players who queue for the same time control are seated at one rated table", async () => {
  const a = connect();
  const b = connect();
  const [wa, wb] = await Promise.all([a.open({ name: "Ann" }), b.open({ name: "Bob" })]);
  const waiting = await a.ask({ type: "queue", seconds: 1 }, "queue");
  assert.equal(waiting.waiting?.seconds, 1);
  b.send({ type: "queue", seconds: 1 });
  const ta = await a.next("table", (m) => m.table?.phase === "playing");
  const tb = await b.next("table", (m) => m.table?.phase === "playing");
  assert.equal(ta.table?.id, tb.table?.id);
  assert.equal(ta.table?.rated, true);
  // Two people and the two bots rated closest to 800.
  assert.deepEqual(
    ta.table?.seatList.map((seat) => [seat.name, seat.kind]),
    [
      ["Ann", "human"],
      ["Bob", "human"],
      ["Dana", "bot"],
      ["Sami", "bot"],
    ],
  );
  assert.equal((await a.next("queue", (m) => m.waiting === null)).waiting, null);
  await a.next("question");

  // The finished match is stored with what the two people traded with each other.
  await a.next("match_end");
  await a.next("rated");
  const files = readdirSync(join(server.dataDir, "matches"));
  const record = JSON.parse(readFileSync(join(server.dataDir, "matches", files[0]!), "utf8"));
  assert.deepEqual(record.players.slice(0, 2), [wa.player.id, wb.player.id]);
  assert.ok(Array.isArray(record.pairs));
  a.close();
  b.close();
});

test("a player nobody joins is seated with three bots near their rating", async () => {
  const c = connect();
  await c.open({ name: "Solo" });
  c.send({ type: "queue", seconds: 1 });
  const table = await c.next("table", (m) => m.table?.phase === "playing");
  assert.deepEqual(
    table.table?.seatList.map((seat) => seat.name),
    ["Solo", "Dana", "Sami", "Oracle"],
  );
  await c.next("match_end");
  c.close();
});

test("leaving the queue, or disconnecting, takes a player out of it", async () => {
  const c = connect();
  await c.open({ name: "Shy" });
  c.send({ type: "queue", seconds: 60 });
  await c.next("queue", (m) => m.waiting !== null);
  const left = await c.ask({ type: "leave_queue" }, "queue");
  assert.equal(left.waiting, null);
  const gone = connect();
  await gone.open({ name: "Gone" });
  await gone.ask({ type: "queue", seconds: 60 }, "queue");
  gone.close();
  // Longer than the lone-player wait: neither of them may be seated.
  await new Promise((resolve) => setTimeout(resolve, 700));
  assert.equal(c.inbox.filter((m) => m.type === "table" && m.table !== null).length, 0);
  assert.match((await c.ask({ type: "queue", seconds: 7 }, "error")).message, /time control/);
  c.close();
});
