// How the app talks to a game: over a WebSocket to the server, or to a table running inside
// this page for offline practice. Both speak the same messages, so the screens do not care.
import { checkBank, drawQuestions } from "../../../questions/draw.ts";
import { type BankQuestion, SAMPLE_BANK } from "../../../questions/sample.ts";
import { REFERENCE_BOTS, standings } from "../../engine/src/index.ts";
import type {
  CategoryId,
  ClientMsg,
  MatchSummary,
  Profile,
  ReplayData,
  ServerMsg,
  TableState,
} from "../../protocol/src/index.ts";
import { Table, type TableSeat } from "../../table/src/index.ts";

export interface Transport {
  readonly kind: "online" | "offline";
  send(msg: ClientMsg): void;
  close(): void;
}

type Listener = (msg: ServerMsg) => void;

const stored = (key: string): string | null => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};
const store = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Private browsing: the account lasts for this visit only.
  }
};

/** Connects to the server and keeps reconnecting with the same account while the page lives. */
export class WsTransport implements Transport {
  readonly kind = "online";
  private ws: WebSocket | null = null;
  private closed = false;
  private queue: ClientMsg[] = [];
  private readonly url: string;
  private readonly onMessage: Listener;
  private readonly onStatus: (connected: boolean) => void;

  constructor(url: string, onMessage: Listener, onStatus: (connected: boolean) => void) {
    this.url = url;
    this.onMessage = onMessage;
    this.onStatus = onStatus;
  }

  /** Resolves true once the first connection opens, false if it cannot be reached. */
  connect(timeoutMs = 2500): Promise<boolean> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), timeoutMs);
      this.open((ok) => {
        clearTimeout(timer);
        resolve(ok);
      });
    });
  }

  private open(first?: (ok: boolean) => void) {
    const ws = new WebSocket(this.url);
    this.ws = ws;
    let opened = false;
    ws.addEventListener("open", () => {
      opened = true;
      ws.send(JSON.stringify({ type: "hello", token: stored("fp.token") ?? undefined }));
      for (const msg of this.queue.splice(0)) ws.send(JSON.stringify(msg));
      this.onStatus(true);
      first?.(true);
    });
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data)) as ServerMsg;
      if (msg.type === "welcome") store("fp.token", msg.token);
      this.onMessage(msg);
    });
    ws.addEventListener("close", () => {
      if (!opened) return first?.(false);
      this.onStatus(false);
      if (!this.closed) setTimeout(() => this.open(), 2000);
    });
  }

  send(msg: ClientMsg) {
    if (this.ws?.readyState === WebSocket.OPEN) return this.ws.send(JSON.stringify(msg));
    // An order clicked while disconnected is dropped, not sent late: by the time the
    // connection is back the price may belong to another question.
    const trading = ["place", "cancel", "cancel_all", "ready"].includes(msg.type);
    if (!trading) this.queue.push(msg);
  }

  close() {
    this.closed = true;
    this.ws?.close();
  }
}

let published: Promise<BankQuestion[] | null> | null = null;

/**
 * The full bank, when the page was published with a `bank.json` next to it (the browser
 * version on GitHub Pages is). Without one, practice mode uses the hand-written sample.
 */
export function publishedBank(): Promise<BankQuestion[] | null> {
  published ??= fetch("bank.json")
    .then((r) => (r.ok ? r.json() : null))
    .then((bank: unknown) => {
      if (bank === null) return null;
      checkBank(bank);
      return bank;
    })
    .catch(() => null);
  return published;
}

/**
 * Runs a table in the page against the reference bots. Practice only: the questions, answers
 * included, ship with the page, so nothing here is rated.
 */
export class LocalTransport implements Transport {
  readonly kind = "offline";
  private profile: Profile;
  private room: {
    state: TableState;
    seats: TableSeat[];
    category: CategoryId;
    table: Table | null;
  } | null = null;
  private bank: readonly BankQuestion[] = SAMPLE_BANK;
  private timer: ReturnType<typeof setInterval> | null = null;
  private finished: { summary: MatchSummary; replay: ReplayData }[] = [];
  private readonly onMessage: Listener;

  constructor(onMessage: Listener) {
    this.onMessage = onMessage;
    this.profile = {
      id: "local",
      name: stored("fp.name") ?? "You",
      username: null,
      rating: 800,
      deviation: 350,
      games: 0,
      wins: 0,
    };
    publishedBank().then((bank) => {
      if (bank) this.bank = bank;
    });
    this.send({ type: "hello" });
  }

  // Replies arrive on a later tick, as they would from a server.
  private emit(msg: ServerMsg) {
    setTimeout(() => this.onMessage(msg), 0);
  }

  private pushTable() {
    const room = this.room;
    this.emit({
      type: "table",
      table: room
        ? {
            ...room.state,
            seats: room.seats.length,
            seatList: room.table?.seatInfo() ?? room.seats.map((s) => ({ ...s, left: false })),
          }
        : null,
    });
  }

  private stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  send(msg: ClientMsg) {
    const room = this.room;
    switch (msg.type) {
      case "hello":
        this.emit({ type: "welcome", token: "local", player: this.profile });
        return this.emit({ type: "lobby", tables: [] });
      case "rename": {
        const name = msg.name.replace(/\s+/g, " ").trim().slice(0, 20);
        if (!name) return;
        this.profile = { ...this.profile, name };
        store("fp.name", name);
        return this.emit({ type: "profile", player: this.profile });
      }
      case "create_table": {
        this.stop();
        const seats: TableSeat[] = [{ name: this.profile.name, kind: "human", rating: 800 }];
        for (const id of msg.bots) {
          const def = REFERENCE_BOTS.find((d) => d.id === id);
          if (def) seats.push({ name: def.name, kind: "bot", rating: def.rating, botId: def.id });
        }
        this.room = {
          seats,
          category: msg.category ?? "mixed",
          table: null,
          state: {
            id: `local-${Date.now().toString(36)}`,
            host: this.profile.name,
            seconds: msg.seconds,
            seats: seats.length,
            maxSeats: msg.maxSeats ?? 6,
            rated: false,
            code: "LOCAL",
            phase: "lobby",
            seatList: [],
            seat: 0,
            isHost: true,
          },
        };
        this.pushTable();
        if (msg.start) this.send({ type: "start" });
        return;
      }
      case "add_bot": {
        const def = REFERENCE_BOTS.find((d) => d.id === msg.bot);
        if (
          !room ||
          !def ||
          room.state.phase !== "lobby" ||
          room.seats.length >= room.state.maxSeats
        )
          return;
        room.seats.push({ name: def.name, kind: "bot", rating: def.rating, botId: def.id });
        return this.pushTable();
      }
      case "start": {
        if (room?.state.phase !== "lobby") return;
        if (room.seats.length < 2)
          return this.emit({ type: "error", message: "A table needs at least two seats." });
        const questions = drawQuestions(this.bank, 5, Math.random, room.category);
        room.table = new Table({
          seats: room.seats,
          questions,
          seconds: room.state.seconds,
          seed: Math.floor(Math.random() * 2 ** 31),
        });
        room.state = { ...room.state, phase: "playing" };
        this.pushTable();
        this.deliver(room.table.start(Date.now()));
        this.timer = setInterval(() => this.tick(), 100);
        return;
      }
      case "place":
      case "cancel":
      case "cancel_all":
      case "ready":
        if (room?.table) this.deliver(room.table.command(0, msg, Date.now()));
        return;
      case "leave":
        this.stop();
        this.room = null;
        return this.pushTable();
      case "get_leaderboard":
        return this.emit({ type: "leaderboard", rows: [] });
      case "get_history":
        return this.emit({ type: "history", matches: this.finished.map((f) => f.summary) });
      case "get_replay": {
        const found = this.finished.find((f) => f.summary.id === msg.match);
        if (found) this.emit({ type: "replay", replay: found.replay });
        return;
      }
      case "join":
        return this.emit({ type: "error", message: "Joining other tables needs the server." });
    }
  }

  /** The page always holds seat 0. */
  private deliver(outs: ReturnType<Table["tick"]>) {
    for (const { to, msg } of outs) if (to === "all" || to === 0) this.emit(msg);
  }

  private tick() {
    const room = this.room;
    if (!room?.table) return;
    this.deliver(room.table.tick(Date.now()));
    if (!room.table.over) return;
    this.stop();
    const { table } = room;
    const id = room.state.id;
    const endedAt = Date.now();
    const order = standings(table.match);
    this.finished.unshift({
      summary: {
        id,
        endedAt,
        seconds: room.state.seconds,
        rated: false,
        seats: table.seatInfo(),
        totals: [...table.match.totals],
        standings: order,
        seat: 0,
        ratingBefore: null,
        ratingAfter: null,
      },
      replay: {
        id,
        endedAt,
        config: table.match.config,
        seats: table.seatInfo(),
        questions: table.questions.map((q) => ({
          text: q.text,
          unit: q.unit,
          scale: q.scale,
          answer: q.answer,
          note: q.note ?? null,
          ...(q.options ? { options: q.options } : {}),
        })),
        inputs: table.inputs,
      },
    });
    room.state = { ...room.state, phase: "over" };
    this.pushTable();
  }

  close() {
    this.stop();
  }
}
