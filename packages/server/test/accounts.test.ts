import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Client, startServer } from "./helpers.ts";

let server: Awaited<ReturnType<typeof startServer>>;
before(async () => {
  server = await startServer();
});
after(() => server.app.close());
const connect = () => new Client(server.url);

test("a guest who makes an account can sign in to it from another connection", async () => {
  const first = connect();
  const welcome = await first.open({ name: "Ada" });
  assert.equal(welcome.player.username, null);
  const made = await first.ask(
    { type: "register", username: "Ada_1", password: "correct horse battery" },
    "profile",
  );
  assert.equal(made.player.username, "Ada_1");
  assert.equal(made.player.id, welcome.player.id);

  // Another device: a fresh guest signs in, with the name in another case.
  const second = connect();
  const guest = await second.open();
  assert.notEqual(guest.player.id, welcome.player.id);
  const signedIn = await second.ask(
    { type: "login", username: "ada_1", password: "correct horse battery" },
    "welcome",
  );
  assert.equal(signedIn.player.id, welcome.player.id);
  assert.equal(signedIn.player.name, "Ada");
  assert.equal(signedIn.token, welcome.token);

  // The guest that signed in is gone: nobody holds its token any more.
  const stale = connect();
  assert.notEqual((await stale.open({ token: guest.token })).player.id, guest.player.id);
  for (const c of [first, second, stale]) c.close();
});

test("a wrong password and an unknown name get the same answer", async () => {
  const owner = connect();
  await owner.open();
  await owner.ask({ type: "register", username: "grace", password: "a long password" }, "profile");
  const other = connect();
  await other.open();
  const wrong = await other.ask(
    { type: "login", username: "grace", password: "not it!!" },
    "error",
  );
  const unknown = await other.ask(
    { type: "login", username: "nobody_here", password: "a long password" },
    "error",
  );
  assert.equal(wrong.message, "Wrong sign-in name or password.");
  assert.equal(unknown.message, wrong.message);
  owner.close();
  other.close();
});

test("a taken name, a bad name and a short password are refused", async () => {
  const owner = connect();
  await owner.open();
  await owner.ask({ type: "register", username: "linus", password: "a long password" }, "profile");
  const c = connect();
  await c.open();
  const reply = async (username: unknown, password: unknown) =>
    (await c.ask({ type: "register", username, password }, "error")).message;
  assert.match(await reply("LINUS", "a long password"), /taken/);
  assert.match(await reply("ab", "a long password"), /3 to 20/);
  assert.match(await reply("has space", "a long password"), /3 to 20/);
  assert.match(await reply("fine_name", "short"), /at least 8/);
  assert.match(await reply("fine_name", 12345678), /password is needed/);
  // A second name for an account that already has one is refused too.
  const again = await owner.ask(
    { type: "register", username: "linus2", password: "a long password" },
    "error",
  );
  assert.match(again.message, /already has a sign-in name/);
  owner.close();
  c.close();
});

test("signing out leaves a fresh guest and the account stays", async () => {
  const c = connect();
  const welcome = await c.open();
  await c.ask({ type: "register", username: "margaret", password: "apollo guidance" }, "profile");
  const guest = await c.ask({ type: "logout" }, "welcome");
  assert.notEqual(guest.player.id, welcome.player.id);
  assert.equal(guest.player.username, null);
  assert.match((await c.ask({ type: "logout" }, "error")).message, /not signed in/);
  const back = await c.ask(
    { type: "login", username: "margaret", password: "apollo guidance" },
    "welcome",
  );
  assert.equal(back.player.id, welcome.player.id);
  c.close();
});

test("changing the password signs other devices out and retires the old password", async () => {
  const laptop = connect();
  const welcome = await laptop.open();
  await laptop.ask(
    { type: "register", username: "barbara", password: "first password" },
    "profile",
  );
  const phone = connect();
  await phone.open({ token: welcome.token });

  const refused = await laptop.ask(
    { type: "set_password", current: "not the password", next: "second password" },
    "error",
  );
  assert.match(refused.message, /current password is wrong/);
  const changed = await laptop.ask(
    { type: "set_password", current: "first password", next: "second password" },
    "welcome",
  );
  assert.notEqual(changed.token, welcome.token);
  assert.equal(await phone.untilClosed(), 4001);

  // The old token and the old password no longer open the account; the new password does.
  const old = connect();
  assert.notEqual((await old.open({ token: welcome.token })).player.id, welcome.player.id);
  const stale = await old.ask(
    { type: "login", username: "barbara", password: "first password" },
    "error",
  );
  assert.equal(stale.message, "Wrong sign-in name or password.");
  const fresh = await old.ask(
    { type: "login", username: "barbara", password: "second password" },
    "welcome",
  );
  assert.equal(fresh.player.id, welcome.player.id);
  laptop.close();
  old.close();
});

test("passwords are stored as salted hashes and sign-in names stay off the leaderboard", async () => {
  const c = connect();
  await c.open();
  await c.ask({ type: "register", username: "hedy", password: "frequency hopping" }, "profile");
  const saved = readFileSync(join(server.dataDir, "players.json"), "utf8");
  assert.equal(saved.includes("frequency hopping"), false);
  const record = JSON.parse(saved).find((p: { username?: string }) => p.username === "hedy");
  assert.match(record.passwordSalt, /^[0-9a-f]{32}$/);
  assert.match(record.passwordHash, /^[0-9a-f]{64}$/);
  const board = await c.ask({ type: "get_leaderboard" }, "leaderboard");
  assert.ok(board.rows.every((row) => row.username === null));
  c.close();
});

test("ten failed sign-ins from one address lock sign-in for that address", async () => {
  // Its own server: the lock would otherwise spill into the other tests.
  const locked = await startServer();
  const owner = new Client(locked.url);
  await owner.open();
  await owner.ask(
    { type: "register", username: "target", password: "the real password" },
    "profile",
  );
  const attacker = new Client(locked.url);
  await attacker.open();
  for (let i = 0; i < 10; i++) {
    const reply = await attacker.ask(
      { type: "login", username: "target", password: `guess number ${i}` },
      "error",
    );
    assert.equal(reply.message, "Wrong sign-in name or password.");
  }
  // Even the right password is refused now, from a new connection too.
  const again = new Client(locked.url);
  await again.open();
  const reply = await again.ask(
    { type: "login", username: "target", password: "the real password" },
    "error",
  );
  assert.match(reply.message, /Too many failed sign-ins/);
  for (const c of [owner, attacker, again]) c.close();
  await locked.app.close();
});
