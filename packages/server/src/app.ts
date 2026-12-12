// The game server: guest accounts, the lobby, live tables and ratings, over one WebSocket per
// client. Everything a client sends is treated as untrusted and checked here; the only place
// answers leave the server is the table runner's settlement message.
import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { extname, join, normalize, resolve, sep } from "node:path";
import { type WebSocket, WebSocketServer } from "ws";
import { pairScore, REFERENCE_BOTS, standings } from "../../engine/src/index.ts";
import {
  type CategoryId,
  type ClientMsg,
  isCategory,
  MAX_SEATS,
  type MatchSummary,
  type Profile,
  SECONDS_OPTIONS,
  type SeatInfo,
  type ServerMsg,
  type TableState,
  type TableSummary,
} from "../../protocol/src/index.ts";
import { type Outgoing, Table, type TableSeat } from "../../table/src/index.ts";
import { analyse } from "./collusion.ts";
import { NEW_PLAYER, rate } from "./glicko2.ts";
import {
  formGroups,
  MATCHMAKING,
  type MatchmakingOptions,
  nearestBots,
  type Waiting,
} from "./matchmaking.ts";
import { cleanUsername, hashPassword, passwordProblem, verifyPassword } from "./passwords.ts";
import type { MatchRecord, PlayerRecord, Store } from "./store.ts";
import type { Vault } from "./vault.ts";

export interface AppOptions {
  store: Store;
  vault: Vault;
  /** Directory of the built client to serve over HTTP; none in tests. */
  clientDir?: string | null;
  allowedSeconds?: readonly number[];
  questionsPerMatch?: number;
  revealMs?: number;
  tickMs?: number;
  /** Messages a connection may send per second; twice that is allowed as a burst. */
  messagesPerSecond?: number;
  /** Read the client address from X-Forwarded-For; only behind a proxy that sets it. */
  trustProxy?: boolean;
  matchmaking?: Partial<MatchmakingOptions>;
  /** Most tables that may exist at once. */
  maxRooms?: number;
  /** A guest who never played and has been gone this long is forgotten. */
  guestIdleMs?: number;
  /** How long a finished table stays up for its players to read the result. */
  keepFinishedMs?: number;
}

interface Conn {
  ws: WebSocket;
  player: PlayerRecord | null;
  /** Room this connection watches without a seat. */
  watching: string | null;
  tokens: number;
  refilledAt: number;
  /** The address this connection comes from, for the failed sign-in counters. */
  key: string;
  /** True while a password operation for this connection is running. */
  busy: boolean;
}

interface Seat extends TableSeat {
  playerId?: string;
}

interface Room {
  id: string;
  code: string;
  hostId: string;
  seconds: number;
  maxSeats: number;
  rated: boolean;
  private: boolean;
  category: CategoryId;
  seats: Seat[];
  phase: "lobby" | "playing" | "over";
  table: Table | null;
  endedAt: number;
  hostGoneAt: number | null;
}

const CODE_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".css": "text/css",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".wasm": "application/wasm",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

const profile = (p: PlayerRecord): Profile => ({
  id: p.id,
  name: p.name,
  username: p.username ?? null,
  rating: Math.round(p.rating),
  deviation: Math.round(p.deviation),
  games: p.games,
  wins: p.wins,
});

function cleanName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  // Drop control and invisible formatting characters, then tidy the spaces.
  const name = raw
    .replace(/[\p{Cc}\p{Cf}]/gu, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 20);
  return name.length > 0 ? name : null;
}

/**
 * The client's address for sign-in limits. Behind a trusted proxy it is the last entry of
 * X-Forwarded-For: the one that proxy added. Earlier entries are whatever the client sent.
 */
export function clientAddress(forwarded: string | string[] | undefined, remote?: string): string {
  const hops = (Array.isArray(forwarded) ? forwarded.join(",") : (forwarded ?? ""))
    .split(",")
    .map((hop) => hop.trim())
    .filter(Boolean);
  return hops.at(-1) || remote || "unknown";
}

export function createApp(options: AppOptions): { server: Server; close(): Promise<void> } {
  const { store, vault } = options;
  const allowedSeconds = options.allowedSeconds ?? SECONDS_OPTIONS;
  const questionsPerMatch = options.questionsPerMatch ?? 5;
  const tickMs = options.tickMs ?? 100;
  const perSecond = options.messagesPerSecond ?? 30;
  const burst = 2 * perSecond;

  const conns = new Set<Conn>();
  const rooms = new Map<string, Room>();
  const byCode = new Map<string, Room>();
  /** Room each player holds a seat in. */
  const seatedAt = new Map<string, string>();
  /** Players waiting for a quick match, with the time control they asked for. */
  const queue = new Map<string, Waiting & { seconds: number }>();
  const matchmaking = { ...MATCHMAKING, ...options.matchmaking };
  const maxRooms = options.maxRooms ?? 2000;
  const guestIdleMs = options.guestIdleMs ?? 30 * 60_000;
  const keepFinishedMs = options.keepFinishedMs ?? 10 * 60_000;
  /** When each player last had a connection, for forgetting idle guests. */
  const lastSeen = new Map<string, number>();

  const send = (conn: Conn, msg: ServerMsg) => {
    if (conn.ws.readyState === conn.ws.OPEN) conn.ws.send(JSON.stringify(msg));
  };
  const connsOf = (playerId: string) => [...conns].filter((c) => c.player?.id === playerId);
  const sendPlayer = (playerId: string, msg: ServerMsg) => {
    for (const conn of connsOf(playerId)) send(conn, msg);
  };
  /** Everyone seated at or watching a room. */
  const audience = (room: Room) =>
    [...conns].filter(
      (c) => c.watching === room.id || (c.player && seatedAt.get(c.player.id) === room.id),
    );

  const seatInfo = (room: Room): SeatInfo[] =>
    room.table?.seatInfo() ??
    room.seats.map((s) => ({ name: s.name, kind: s.kind, rating: s.rating, left: false }));
  const summary = (room: Room): TableSummary => ({
    id: room.id,
    host: store.player(room.hostId)?.name ?? "Host",
    seconds: room.seconds,
    seats: room.seats.length,
    maxSeats: room.maxSeats,
    rated: room.rated,
  });
  const stateFor = (room: Room, conn: Conn): TableState => {
    const seat = room.seats.findIndex((s) => s.playerId && s.playerId === conn.player?.id);
    return {
      ...summary(room),
      code: room.code,
      phase: room.phase,
      seatList: seatInfo(room),
      seat: seat >= 0 ? seat : null,
      isHost: conn.player?.id === room.hostId,
    };
  };
  const pushRoom = (room: Room) => {
    for (const conn of audience(room)) send(conn, { type: "table", table: stateFor(room, conn) });
  };
  const lobbyList = () =>
    [...rooms.values()].filter((r) => r.phase === "lobby" && !r.private).map(summary);
  // The lobby goes to every connection, so a burst of changes is sent once, on the next tick.
  let lobbyDirty = false;
  const pushLobby = () => {
    lobbyDirty = true;
  };
  const flushLobby = () => {
    if (!lobbyDirty) return;
    lobbyDirty = false;
    const tables = lobbyList();
    for (const conn of conns) send(conn, { type: "lobby", tables });
  };

  const dispatch = (room: Room, outs: Outgoing[]) => {
    if (outs.length === 0) return;
    const everyone = audience(room);
    for (const { to, msg } of outs) {
      if (to === "all") for (const conn of everyone) send(conn, msg);
      else {
        // A player who left this match and sat down elsewhere must not get its messages.
        const playerId = room.seats[to]?.playerId;
        if (playerId && seatedAt.get(playerId) === room.id) sendPlayer(playerId, msg);
      }
    }
  };

  const closeRoom = (room: Room) => {
    for (const conn of audience(room)) {
      conn.watching = null;
      send(conn, { type: "table", table: null });
    }
    for (const seat of room.seats) {
      // Only seats that still point here: the player may be at a later table by now.
      if (seat.playerId && seatedAt.get(seat.playerId) === room.id) seatedAt.delete(seat.playerId);
    }
    rooms.delete(room.id);
    byCode.delete(room.code);
  };

  /** Records a finished (or abandoned) match and updates ratings. */
  const finish = (room: Room) => {
    const table = room.table!;
    const { match } = table;
    room.phase = "over";
    room.endedAt = Date.now();
    const order = standings(match);
    const ratings: MatchRecord["ratings"] = room.seats.map(() => null);
    if (room.rated && room.seats.length > 1) {
      const before = room.seats.map((seat) =>
        seat.playerId ? store.player(seat.playerId) : undefined,
      );
      const weight = 1 / (room.seats.length - 1);
      const after = room.seats.map((_, i) => {
        const player = before[i];
        if (!player) return null;
        const opponents = room.seats.flatMap((other, j) =>
          // Someone who left without making a single trade gives nobody a win: otherwise a
          // throwaway guest could sit down, leave, and hand over rating.
          j === i || (match.left[j] && !table.traded.has(j))
            ? []
            : [
                {
                  rating: before[j]?.rating ?? other.rating,
                  // A bot's rating is fixed and known, so it carries no uncertainty.
                  deviation: before[j]?.deviation ?? 0,
                  score: pairScore(match, i, j),
                  weight,
                },
              ],
        );
        return rate(player, opponents);
      });
      room.seats.forEach((seat, i) => {
        const player = before[i];
        const next = after[i];
        if (!player || !next || !seat.playerId) return;
        ratings[i] = { before: Math.round(player.rating), after: Math.round(next.rating) };
        Object.assign(player, next);
        player.games += 1;
        if (order[0] === i) player.wins += 1;
        // Not to someone who has since sat down at another table: it would land on that one.
        const elsewhere = seatedAt.get(seat.playerId) ?? room.id;
        if (elsewhere === room.id) {
          sendPlayer(seat.playerId, {
            type: "rated",
            before: ratings[i].before,
            after: ratings[i].after,
          });
        }
        sendPlayer(seat.playerId, { type: "profile", player: profile(player) });
      });
      store.savePlayers();
    }
    store.addMatch({
      id: room.id,
      endedAt: room.endedAt,
      seconds: room.seconds,
      rated: room.rated,
      config: match.config,
      seats: table.seatInfo(),
      players: room.seats.map((seat) => seat.playerId ?? null),
      questions: table.questions.slice(0, match.results.length),
      inputs: table.inputs,
      totals: [...match.totals],
      standings: order,
      ratings,
      ...(room.rated
        ? {
            pairs: analyse(
              match.config,
              table.inputs,
              room.seats.map((seat) => seat.kind === "human"),
            ),
          }
        : {}),
    });
    pushRoom(room);
  };

  const startRoom = (room: Room) => {
    const questions = vault.draw(questionsPerMatch, Math.random, room.category);
    room.table = new Table({
      seats: room.seats,
      questions,
      seconds: room.seconds,
      seed: randomInt(1, 2 ** 31 - 1),
      revealMs: options.revealMs,
    });
    room.phase = "playing";
    pushRoom(room);
    pushLobby();
    dispatch(room, room.table.start(Date.now()));
  };

  const newCode = (): string => {
    for (let attempt = 0; attempt < 100; attempt++) {
      const code = Array.from(
        { length: 4 },
        () => CODE_LETTERS[randomInt(CODE_LETTERS.length)],
      ).join("");
      if (!byCode.has(code)) return code;
    }
    throw new Error("no free table code");
  };

  const sendQueue = (playerId: string) => {
    const waiting = queue.get(playerId);
    sendPlayer(playerId, {
      type: "queue",
      waiting: waiting ? { seconds: waiting.seconds, since: waiting.since, now: Date.now() } : null,
    });
  };
  const leaveQueue = (playerId: string) => {
    if (queue.delete(playerId)) sendQueue(playerId);
  };

  /** Seats every group the matchmaking rules say is ready, with bots in the empty seats. */
  const runMatchmaking = (now: number) => {
    for (const seconds of new Set([...queue.values()].map((w) => w.seconds))) {
      const waiting = [...queue.values()].filter((w) => w.seconds === seconds);
      for (const group of formGroups(waiting, now, matchmaking)) {
        if (rooms.size >= maxRooms) return;
        const players = group.flatMap((w) => store.player(w.id) ?? []);
        for (const w of group) leaveQueue(w.id);
        if (players.length === 0) continue;
        const average = players.reduce((sum, p) => sum + p.rating, 0) / players.length;
        const room: Room = {
          id: randomUUID(),
          code: newCode(),
          hostId: players[0]!.id,
          seconds,
          maxSeats: matchmaking.seats,
          rated: true,
          private: true,
          category: "mixed",
          seats: [
            ...players.map((p) => ({
              kind: "human" as const,
              name: p.name,
              rating: Math.round(p.rating),
              playerId: p.id,
            })),
            ...nearestBots(average, matchmaking.seats - players.length).map((def) => ({
              kind: "bot" as const,
              name: def.name,
              rating: def.rating,
              botId: def.id,
            })),
          ],
          phase: "lobby",
          table: null,
          endedAt: 0,
          hostGoneAt: null,
        };
        rooms.set(room.id, room);
        byCode.set(room.code, room);
        for (const p of players) {
          seatedAt.set(p.id, room.id);
          for (const conn of connsOf(p.id)) conn.watching = null;
        }
        startRoom(room);
      }
    }
  };

  /** Takes a player out of the room they sit in. Returns false if a live match holds them. */
  const leaveSeat = (player: PlayerRecord): boolean => {
    const room = rooms.get(seatedAt.get(player.id) ?? "");
    if (!room) return true;
    if (room.phase === "playing") return false;
    if (room.phase === "lobby") {
      if (room.hostId === player.id) closeRoom(room);
      else {
        room.seats = room.seats.filter((s) => s.playerId !== player.id);
        seatedAt.delete(player.id);
        sendPlayer(player.id, { type: "table", table: null });
        pushRoom(room);
      }
      pushLobby();
    } else {
      seatedAt.delete(player.id);
      sendPlayer(player.id, { type: "table", table: null });
    }
    return true;
  };

  const attach = (conn: Conn, room: Room) => {
    send(conn, { type: "table", table: stateFor(room, conn) });
    if (!room.table) return;
    const seat = room.seats.findIndex((s) => s.playerId && s.playerId === conn.player?.id);
    for (const msg of room.table.snapshot(seat >= 0 ? seat : null, Date.now())) send(conn, msg);
  };

  const newGuest = (name: unknown): PlayerRecord => {
    const player: PlayerRecord = {
      id: randomUUID(),
      token: randomBytes(24).toString("hex"),
      name: cleanName(name) ?? `Player ${randomInt(1000, 9999)}`,
      ...NEW_PLAYER,
      games: 0,
      wins: 0,
    };
    store.addPlayer(player);
    return player;
  };

  /** Puts a connection in a player's shoes: their profile, the lobby, their table if any. */
  const enter = (conn: Conn, player: PlayerRecord, switched = false) => {
    conn.player = player;
    conn.watching = null;
    send(conn, { type: "welcome", token: player.token, player: profile(player) });
    send(conn, { type: "lobby", tables: lobbyList() });
    lastSeen.set(player.id, Date.now());
    sendQueue(player.id);
    // Back at their seat, if they have one.
    const room = rooms.get(seatedAt.get(player.id) ?? "");
    if (room) {
      if (room.hostId === player.id) room.hostGoneAt = null;
      attach(conn, room);
    } else if (switched) {
      // The connection may have been looking at the previous player's table.
      send(conn, { type: "table", table: null });
    }
  };

  /** A connection stops acting for a player: by closing, signing in as another, or signing out. */
  const departed = (player: PlayerRecord, replaced = false) => {
    if (connsOf(player.id).length > 0) return;
    lastSeen.set(player.id, Date.now());
    queue.delete(player.id);
    for (const room of rooms.values()) {
      if (room.phase === "lobby" && room.hostId === player.id) room.hostGoneAt = Date.now();
    }
    // A guest replaced by a sign-in, who never played and sits nowhere, leaves nothing behind:
    // the browser has dropped that guest's token, so nobody could come back as them.
    const idle = !player.username && player.games === 0 && !seatedAt.has(player.id);
    const hosting = [...rooms.values()].some((r) => r.hostId === player.id);
    if (replaced && idle && !hosting && store.matchesOf(player.id, 1).length === 0) {
      store.removePlayer(player);
    }
  };

  // Failed sign-ins, per connection and per username, to slow down guessing.
  const FAIL_WINDOW = 15 * 60_000;
  const failures = new Map<string, number[]>();
  const blocked = (key: string, limit: number, now: number): boolean => {
    const recent = (failures.get(key) ?? []).filter((t) => now - t < FAIL_WINDOW);
    if (recent.length > 0) failures.set(key, recent);
    else failures.delete(key);
    return recent.length >= limit;
  };
  const failed = (key: string, now: number) => {
    failures.set(key, [...(failures.get(key) ?? []), now]);
  };
  /** Every password operation an address starts, right or wrong, so none can be spammed. */
  const attempts = new Map<string, number[]>();
  const tooMany = (key: string, now: number): boolean => {
    const recent = (attempts.get(key) ?? []).filter((t) => now - t < FAIL_WINDOW);
    recent.push(now);
    attempts.set(key, recent);
    return recent.length > 30;
  };
  /** Wrong table codes per connection in the last minute, against sweeping the code space. */
  const wrongCodes = new WeakMap<Conn, number[]>();
  /** Password checks in flight; scrypt is deliberately slow, so only a few run at once. */
  let hashing = 0;
  const MAX_HASHING = 4;

  /** Runs one slow password operation for a connection, then `then` if it is still open. */
  const withPassword = <T>(conn: Conn, work: () => Promise<T>, then: (result: T) => void) => {
    if (hashing >= MAX_HASHING || conn.busy) {
      return send(conn, { type: "error", message: "The server is busy. Try again in a moment." });
    }
    hashing += 1;
    conn.busy = true;
    work()
      .then((result) => {
        if (conns.has(conn)) then(result);
      })
      .catch((error) => {
        console.error("password operation failed", error);
        send(conn, { type: "error", message: "That request failed." });
      })
      .finally(() => {
        hashing -= 1;
        conn.busy = false;
      });
  };

  const handle = (conn: Conn, msg: ClientMsg) => {
    if (msg.type === "hello") {
      // One hello per connection: a second one would leave the first player's table and
      // queue entry behind with nobody attached.
      if (conn.player) return send(conn, { type: "error", message: "Already signed in." });
      const known = typeof msg.token === "string" ? store.playerByToken(msg.token) : undefined;
      return enter(conn, known ?? newGuest(msg.name));
    }
    const player = conn.player;
    if (!player) return send(conn, { type: "error", message: "Say hello first." });
    const fail = (message: string) => send(conn, { type: "error", message });
    const room = rooms.get(seatedAt.get(player.id) ?? conn.watching ?? "");
    const isHost = room?.hostId === player.id;

    switch (msg.type) {
      case "register": {
        if (player.username) return fail("This account already has a sign-in name.");
        const username = cleanUsername(msg.username);
        if (!username) {
          return fail("A sign-in name has 3 to 20 letters, digits or underscores.");
        }
        const problem = passwordProblem(msg.password);
        if (problem) return fail(problem);
        // Counted before the name is looked up, so names cannot be probed without limit.
        if (tooMany(conn.key, Date.now()))
          return fail(
            "Too many sign-in requests from this address; wait 15 minutes and try again.",
          );
        if (store.playerByUsername(username)) return fail("That sign-in name is taken.");
        return withPassword(
          conn,
          () => hashPassword(msg.password),
          ({ salt, hash }) => {
            // Someone else may have taken the name while the password was being hashed.
            if (store.playerByUsername(username)) return fail("That sign-in name is taken.");
            if (player.username) return fail("This account already has a sign-in name.");
            store.setCredentials(player, username, salt, hash);
            for (const other of connsOf(player.id)) {
              send(other, { type: "profile", player: profile(player) });
            }
          },
        );
      }
      case "login": {
        const now = Date.now();
        const username = cleanUsername(msg.username);
        const wrong = "Wrong sign-in name or password.";
        if (!username || typeof msg.password !== "string" || msg.password.length > 200) {
          return fail(wrong);
        }
        // Limits are per address, never per name: locking a name would let anyone shut its
        // owner out by guessing wrong ten times.
        if (blocked(conn.key, 10, now)) {
          return fail("Too many failed sign-ins; wait 15 minutes and try again.");
        }
        if (tooMany(conn.key, now))
          return fail(
            "Too many sign-in requests from this address; wait 15 minutes and try again.",
          );
        if (seatedAt.has(player.id) && rooms.get(seatedAt.get(player.id)!)?.phase === "playing") {
          return fail("Finish or leave your match first.");
        }
        const account = store.playerByUsername(username);
        // An unknown name costs the same time as a wrong password, so names cannot be probed.
        const stored =
          account?.passwordSalt && account.passwordHash
            ? { salt: account.passwordSalt, hash: account.passwordHash }
            : { salt: "00".repeat(16), hash: "00".repeat(32) };
        return withPassword(
          conn,
          () => verifyPassword(msg.password, stored),
          (ok) => {
            if (!ok || !account) {
              failed(conn.key, Date.now());
              return fail(wrong);
            }
            if (account.id === conn.player?.id) return enter(conn, account, true);
            const guest = conn.player;
            if (guest && !leaveSeat(guest)) return fail("Finish or leave your match first.");
            enter(conn, account, true);
            if (guest) departed(guest, true);
          },
        );
      }
      case "logout": {
        if (!player.username) return fail("You are not signed in.");
        enter(conn, newGuest(undefined), true);
        return departed(player);
      }
      case "set_password": {
        if (!player.username || !player.passwordSalt || !player.passwordHash) {
          return fail("You are not signed in.");
        }
        const problem = passwordProblem(msg.next);
        if (problem) return fail(problem);
        if (typeof msg.current !== "string" || msg.current.length > 200) {
          return fail("The current password is wrong.");
        }
        if (blocked(conn.key, 10, Date.now())) {
          return fail("Too many failed attempts; wait 15 minutes and try again.");
        }
        if (tooMany(conn.key, Date.now()))
          return fail(
            "Too many sign-in requests from this address; wait 15 minutes and try again.",
          );
        const stored = { salt: player.passwordSalt, hash: player.passwordHash };
        const username = player.username;
        return withPassword(
          conn,
          async () => ((await verifyPassword(msg.current, stored)) ? hashPassword(msg.next) : null),
          (next) => {
            if (!next) {
              failed(conn.key, Date.now());
              return fail("The current password is wrong.");
            }
            store.setCredentials(player, username, next.salt, next.hash);
            // A new token signs out every device that still holds the old one.
            store.rotateToken(player, randomBytes(24).toString("hex"));
            for (const other of connsOf(player.id)) {
              if (other === conn) {
                send(other, { type: "welcome", token: player.token, player: profile(player) });
              } else {
                // Cut off at once: a peer that ignores the close frame gets nothing more done.
                other.player = null;
                other.ws.close(4001, "signed out");
                setTimeout(() => other.ws.terminate(), 1000).unref();
              }
            }
          },
        );
      }
      case "rename": {
        const name = cleanName(msg.name);
        if (!name) return fail("A name has 1 to 20 characters.");
        player.name = name;
        // Written by the next flush, so renaming in a loop cannot hammer the disk.
        store.touch();
        return send(conn, { type: "profile", player: profile(player) });
      }
      case "create_table": {
        if (!allowedSeconds.includes(msg.seconds)) return fail("That time control is not offered.");
        const maxSeats = msg.maxSeats ?? 6;
        if (!Number.isInteger(maxSeats) || maxSeats < 2 || maxSeats > MAX_SEATS) {
          return fail(`A table seats 2 to ${MAX_SEATS}.`);
        }
        const bots = Array.isArray(msg.bots) ? msg.bots : [];
        const defs = bots.map((id) => REFERENCE_BOTS.find((def) => def.id === id));
        if (defs.some((def) => !def) || defs.length + 1 > maxSeats) {
          return fail("Those bots do not fit.");
        }
        if (!leaveSeat(player)) return fail("Finish or leave your current match first.");
        leaveQueue(player.id);
        // One table per host: an earlier one still waiting is closed, a running one blocks.
        for (const other of [...rooms.values()]) {
          if (other.hostId !== player.id || other.phase === "over") continue;
          if (other.phase === "playing") return fail("The table you host is still playing.");
          closeRoom(other);
        }
        if (rooms.size >= maxRooms) return fail("The server is full. Try again in a few minutes.");
        const code = newCode();
        const created: Room = {
          id: randomUUID(),
          code,
          hostId: player.id,
          seconds: msg.seconds,
          maxSeats,
          rated: msg.private !== true,
          private: msg.private === true,
          category: isCategory(msg.category) ? msg.category : "mixed",
          seats: [],
          phase: "lobby",
          table: null,
          endedAt: 0,
          hostGoneAt: null,
        };
        created.seats.push({
          kind: "human",
          name: player.name,
          rating: Math.round(player.rating),
          playerId: player.id,
        });
        seatedAt.set(player.id, created.id);
        conn.watching = null;
        for (const def of defs) {
          created.seats.push({ kind: "bot", name: def!.name, rating: def!.rating, botId: def!.id });
        }
        rooms.set(created.id, created);
        byCode.set(code, created);
        pushRoom(created);
        pushLobby();
        if (msg.start === true) handle(conn, { type: "start" });
        return;
      }
      case "join": {
        const key = typeof msg.table === "string" ? msg.table : "";
        const target = rooms.get(key) ?? byCode.get(key.toUpperCase());
        if (!target) {
          const now = Date.now();
          const wrong = (wrongCodes.get(conn) ?? []).filter((t) => now - t < 60_000);
          wrong.push(now);
          wrongCodes.set(conn, wrong);
          if (wrong.length > 20) return fail("Too many wrong codes. Wait a minute.");
          return fail("No table with that id or code.");
        }
        if ((wrongCodes.get(conn)?.length ?? 0) > 20) {
          return fail("Too many wrong codes. Wait a minute.");
        }
        if (seatedAt.get(player.id) === target.id) return attach(conn, target);
        const wantsSeat = target.phase === "lobby";
        if (wantsSeat && target.seats.length >= target.maxSeats) return fail("That table is full.");
        if (wantsSeat) {
          if (!leaveSeat(player)) return fail("Finish or leave your current match first.");
          leaveQueue(player.id);
          target.seats.push({
            kind: "human",
            name: player.name,
            rating: Math.round(player.rating),
            playerId: player.id,
          });
          seatedAt.set(player.id, target.id);
          conn.watching = null;
          pushRoom(target);
          return pushLobby();
        }
        conn.watching = target.id;
        return attach(conn, target);
      }
      case "queue": {
        if (!allowedSeconds.includes(msg.seconds)) return fail("That time control is not offered.");
        if (!leaveSeat(player)) return fail("Finish or leave your current match first.");
        for (const other of connsOf(player.id)) other.watching = null;
        queue.set(player.id, {
          id: player.id,
          rating: player.rating,
          since: Date.now(),
          seconds: msg.seconds,
        });
        return sendQueue(player.id);
      }
      case "leave_queue":
        queue.delete(player.id);
        return sendQueue(player.id);
      case "add_bot": {
        const def = REFERENCE_BOTS.find((d) => d.id === msg.bot);
        if (!room || !isHost || room.phase !== "lobby")
          return fail("Only the host can add bots before the start.");
        if (!def || room.seats.length >= room.maxSeats) return fail("That bot does not fit.");
        room.seats.push({ kind: "bot", name: def.name, rating: def.rating, botId: def.id });
        pushRoom(room);
        return pushLobby();
      }
      case "start": {
        if (!room || !isHost || room.phase !== "lobby")
          return fail("Only the host can start the table.");
        if (room.seats.length < 2) return fail("A table needs at least two seats.");
        return startRoom(room);
      }
      case "place":
      case "cancel":
      case "cancel_all":
      case "ready":
      case "leave": {
        if (!room) return fail("You are not at a table.");
        const seat = room.seats.findIndex((s) => s.playerId === player.id);
        if (msg.type === "leave" && (seat < 0 || room.phase !== "playing")) {
          if (seat < 0) {
            conn.watching = null;
            return send(conn, { type: "table", table: null });
          }
          leaveSeat(player);
          return;
        }
        if (seat < 0 || room.phase !== "playing" || !room.table)
          return fail("You are not playing at this table.");
        dispatch(room, room.table.command(seat, msg, Date.now()));
        if (msg.type === "leave") {
          seatedAt.delete(player.id);
          sendPlayer(player.id, { type: "table", table: null });
          if (room.table.abandoned) finish(room);
        }
        return;
      }
      case "get_leaderboard":
        return send(conn, {
          type: "leaderboard",
          // A sign-in name is shown to its owner only.
          rows: store.leaderboard(50).map((row) => ({ ...profile(row), username: null })),
        });
      case "get_history": {
        const matches = store.matchesOf(player.id, 30).map((m): MatchSummary => {
          const seat = m.players.indexOf(player.id);
          return {
            id: m.id,
            endedAt: m.endedAt,
            seconds: m.seconds,
            rated: m.rated,
            seats: m.seats,
            totals: m.totals,
            standings: m.standings,
            seat,
            ratingBefore: m.ratings[seat]?.before ?? null,
            ratingAfter: m.ratings[seat]?.after ?? null,
          };
        });
        return send(conn, { type: "history", matches });
      }
      case "get_replay": {
        const m = typeof msg.match === "string" ? store.match(msg.match) : undefined;
        // Only those who played it: a replay holds the answers of five bank questions.
        if (!m?.players.includes(player.id)) return fail("No finished match with that id.");
        return send(conn, {
          type: "replay",
          replay: {
            id: m.id,
            endedAt: m.endedAt,
            config: m.config,
            seats: m.seats,
            questions: m.questions.map((q) => ({
              text: q.text,
              unit: q.unit,
              scale: q.scale,
              answer: q.answer,
              note: q.note ?? null,
              ...(q.options ? { options: q.options } : {}),
            })),
            inputs: m.inputs,
          },
        });
      }
      default:
        return fail("Unknown message.");
    }
  };

  const server = createServer(async (req, res) => {
    let path: string;
    try {
      path = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    } catch {
      // A malformed escape such as "/%E0%A4%A" must not take the process down.
      return res.writeHead(400).end();
    }
    if (path === "/healthz") return res.writeHead(200, { "content-type": "text/plain" }).end("ok");
    if (!options.clientDir) return res.writeHead(404).end();
    const root = resolve(options.clientDir);
    let file = normalize(join(root, path));
    if (file !== root && !file.startsWith(root + sep)) return res.writeHead(403).end();
    // Any path that is not a file belongs to the single-page app.
    if (extname(file) === "") file = join(root, "index.html");
    try {
      const body = await readFile(file);
      res
        .writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" })
        .end(body);
    } catch {
      res.writeHead(404).end();
    }
  });

  const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 64 * 1024 });
  const address = (req: IncomingMessage): string =>
    clientAddress(
      options.trustProxy ? req.headers["x-forwarded-for"] : undefined,
      req.socket.remoteAddress,
    );
  wss.on("connection", (ws, req) => {
    const conn: Conn = {
      ws,
      player: null,
      watching: null,
      tokens: burst,
      refilledAt: Date.now(),
      key: `ip:${address(req)}`,
      busy: false,
    };
    conns.add(conn);
    // ws reports a bad frame (for one, a message over maxPayload) as an error event and then
    // closes the connection. Without a listener that event would take the process down.
    ws.on("error", () => {});
    ws.on("message", (data) => {
      const now = Date.now();
      conn.tokens = Math.min(burst, conn.tokens + ((now - conn.refilledAt) / 1000) * perSecond);
      conn.refilledAt = now;
      if (conn.tokens < 1)
        return send(conn, { type: "error", message: "Too many messages. Slow down." });
      conn.tokens -= 1;
      let msg: ClientMsg;
      try {
        msg = JSON.parse(String(data));
      } catch {
        return send(conn, { type: "error", message: "Messages must be JSON." });
      }
      if (typeof msg !== "object" || msg === null || typeof msg.type !== "string") {
        return send(conn, { type: "error", message: "Messages need a type." });
      }
      try {
        handle(conn, msg);
      } catch (error) {
        // A bug in one handler must not end every running table.
        console.error("message handler failed", msg.type, error);
        send(conn, { type: "error", message: "That request failed." });
      }
    });
    ws.on("close", () => {
      conns.delete(conn);
      if (conn.player) departed(conn.player);
    });
  });

  let lastSweep = Date.now();
  /** Once a minute: forget idle guests and old sign-in counters, write small changes. */
  const sweep = (now: number) => {
    for (const player of store.allPlayers()) {
      if (player.username || player.games > 0 || player.kept) continue;
      if (connsOf(player.id).length > 0 || seatedAt.has(player.id) || queue.has(player.id)) {
        continue;
      }
      if ([...rooms.values()].some((room) => room.hostId === player.id)) continue;
      if (now - (lastSeen.get(player.id) ?? now) < guestIdleMs) continue;
      store.removePlayer(player);
      lastSeen.delete(player.id);
    }
    for (const counters of [failures, attempts]) {
      for (const [key, times] of counters) {
        if (times.every((t) => now - t >= FAIL_WINDOW)) counters.delete(key);
      }
    }
  };

  const tick = () => {
    const now = Date.now();
    if (queue.size > 0) runMatchmaking(now);
    flushLobby();
    for (const room of [...rooms.values()]) {
      if (room.phase === "playing" && room.table) {
        dispatch(room, room.table.tick(now));
        if (room.table.over) finish(room);
      } else if (room.phase === "over" && now - room.endedAt > keepFinishedMs) {
        closeRoom(room);
      } else if (
        room.phase === "lobby" &&
        room.hostGoneAt !== null &&
        now - room.hostGoneAt > 30_000
      ) {
        closeRoom(room);
        pushLobby();
      }
    }
    if (now - lastSweep >= Math.min(60_000, guestIdleMs)) {
      lastSweep = now;
      sweep(now);
    }
    store.flush();
  };
  const timer = setInterval(() => {
    try {
      tick();
    } catch (error) {
      // A full disk or a bug in one table must not stop the clock for every other table.
      console.error("tick failed", error);
    }
  }, tickMs);

  return {
    server,
    close: () =>
      new Promise((resolve) => {
        clearInterval(timer);
        store.flush();
        for (const conn of conns) conn.ws.terminate();
        wss.close(() => server.close(() => resolve()));
      }),
  };
}
