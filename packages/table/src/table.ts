// Runs one table: the engine, the bots in the bot seats, the clock and the reveal between
// questions. It is pure (time comes in as an argument), so the same code runs on the server
// for live tables and inside the browser for offline practice.
//
// The table holds the answers. Nothing it sends carries an answer until that question has
// settled; that is the property the server relies on.
import {
  applyInput,
  type Bot,
  bookView,
  createMatch,
  DEFAULT_CONFIG,
  drawSignals,
  type Event,
  type Fill,
  type Input,
  LINEAR_NOISE,
  type Match,
  makeReferenceBot,
  mulberry32,
  playerView,
  REFERENCE_BOTS,
  type Refusal,
  type Rng,
  type ScaleId,
  standings,
  submit,
} from "../../engine/src/index.ts";
import type { SeatInfo, TableCommand, TableMsg } from "../../protocol/src/index.ts";

export interface TableQuestion {
  text: string;
  unit: string;
  scale: ScaleId;
  /** The answer; with `options`, the index of the right one. */
  answer: number;
  /** Multiple choice: one yes/no contract per option, settling at 100 for the right one. */
  options?: string[];
  note?: string | null;
  /** Multiplies the bots' estimate error on this question. */
  difficulty?: number;
}

export interface TableSeat {
  name: string;
  kind: "human" | "bot";
  rating: number;
  /** Id of a reference bot, for bot seats. */
  botId?: string;
}

export interface TableOptions {
  seats: TableSeat[];
  questions: TableQuestion[];
  seconds: number;
  seed: number;
  /** Pause on the answer before the next question opens. */
  revealMs?: number;
  botTickMs?: number;
}

export interface Outgoing {
  /** A seat index, or everyone at and watching the table. */
  to: number | "all";
  msg: TableMsg;
}

export class Table {
  readonly match: Match;
  /** Everything fed to the engine, in order: enough to replay the match exactly. */
  readonly inputs: Input[] = [];
  readonly seats: TableSeat[];
  readonly questions: TableQuestion[];
  /** Per seat, one bot per contract of the current question; empty for a human seat. */
  private readonly bots: Bot[][];
  private readonly makeBot: ((contract: number) => Bot)[] | null[];
  private readonly noises: number[];
  private readonly rng: Rng;
  private readonly revealMs: number;
  private readonly botTickMs: number;
  private nextBotAt = 0;
  private nextQuestionAt: number | null = null;
  private ready = new Set<number>();
  private out: Outgoing[] = [];
  /** Contracts whose book changed, and seat:contract pairs whose account changed. */
  /** Seats that have made at least one trade in this match. */
  readonly traded = new Set<number>();
  private bookDirty = new Set<number>();
  private ownDirty = new Set<string>();

  constructor(options: TableOptions) {
    this.seats = options.seats;
    this.questions = options.questions;
    this.revealMs = options.revealMs ?? 8000;
    this.botTickMs = options.botTickMs ?? 250;
    this.rng = mulberry32(options.seed);
    this.match = createMatch({
      ...DEFAULT_CONFIG,
      players: options.seats.length,
      questions: options.questions.length,
      secondsPerQuestion: options.seconds,
    });
    const defs = options.seats.map((seat) => REFERENCE_BOTS.find((def) => def.id === seat.botId));
    this.makeBot = defs.map((def, i) =>
      def
        ? (contract: number) =>
            makeReferenceBot(def, mulberry32(options.seed * 31 + i + 7919 * contract))
        : null,
    ) as typeof this.makeBot;
    this.bots = this.makeBot.map((make) => (make ? [make(0)] : []));
    this.noises = defs.map((def) => def?.noise ?? 0);
  }

  get over(): boolean {
    return this.match.phase === "over";
  }

  /** True once every human has left: nobody is watching the result. */
  get abandoned(): boolean {
    return this.seats.every((seat, i) => seat.kind === "bot" || this.match.left[i]);
  }

  seatInfo(): SeatInfo[] {
    return this.seats.map((seat, i) => ({
      name: seat.name,
      kind: seat.kind,
      rating: seat.rating,
      left: this.match.left[i]!,
    }));
  }

  start(now: number): Outgoing[] {
    this.openNext(now);
    return this.flush();
  }

  command(seat: number, command: TableCommand, now: number): Outgoing[] {
    if (command.type === "ready") {
      if (this.match.phase === "settled") {
        this.ready.add(seat);
        const waiting = this.seats.some(
          (s, i) => s.kind === "human" && !this.match.left[i] && !this.ready.has(i),
        );
        if (!waiting) this.openNext(now);
      }
      return this.flush();
    }
    const engineCommand =
      command.type === "place"
        ? ({
            kind: "place",
            side: command.side,
            price: command.price,
            qty: command.qty,
            ...(command.contract ? { contract: command.contract } : {}),
          } as const)
        : command.type === "cancel"
          ? ({ kind: "cancel", orderId: command.orderId } as const)
          : command.type === "cancel_all"
            ? ({ kind: "cancelAll" } as const)
            : ({ kind: "leave" } as const);
    const reason = this.submit(seat, engineCommand, now);
    if (reason) this.out.push({ to: seat, msg: { type: "reject", reason } });
    if (command.type === "leave" && !reason) {
      this.out.push({ to: "all", msg: { type: "seats", seats: this.seatInfo() } });
    }
    return this.flush();
  }

  /** Advances the clock: runs the bots, closes and settles a question, opens the next. */
  tick(now: number): Outgoing[] {
    const { match } = this;
    if (match.phase === "trading") {
      if (now >= match.closesAt) {
        this.apply({ kind: "step", t: now });
        this.sync();
        this.settle(now);
      } else if (now >= this.nextBotAt) {
        this.nextBotAt = now + this.botTickMs;
        this.runBots(now);
      }
    } else if (
      match.phase === "settled" &&
      this.nextQuestionAt !== null &&
      now >= this.nextQuestionAt
    ) {
      this.openNext(now);
    }
    return this.flush();
  }

  /** Everything a newly connected or reconnected viewer needs to draw the table. */
  snapshot(seat: number | null, now: number): TableMsg[] {
    const { match } = this;
    const msgs: TableMsg[] = [{ type: "seats", seats: this.seatInfo() }];
    if (match.question < 0) return msgs;
    msgs.push(this.questionMsg(now));
    match.books.forEach((_, contract) => {
      msgs.push(this.bookMsg(contract));
    });
    const recent = match.tapes
      .flat()
      .sort((a, b) => a.takerOrderId - b.takerOrderId)
      .slice(-30);
    for (const fill of recent) msgs.push(this.tradeMsg(fill));
    if (seat !== null) {
      match.books.forEach((_, contract) => {
        msgs.push(this.ownMsg(seat, contract));
      });
    }
    if (match.phase === "settled" || match.phase === "over") msgs.push(this.settledMsg(now));
    if (match.phase === "over") msgs.push(this.endMsg());
    return msgs;
  }

  private submit(seat: number, command: Parameters<typeof submit>[2], now: number): Refusal | null {
    const before = this.match.seq;
    const input: Input = { kind: "submit", t: now, player: seat, command };
    const result = submit(this.match, seat, command, now);
    if (!result.ok) return result.reason;
    if (this.match.seq !== before) this.inputs.push(input);
    this.track(result.events);
    return null;
  }

  private apply(input: Input): void {
    this.inputs.push(input);
    this.track(applyInput(this.match, input));
  }

  private track(events: Event[]): void {
    for (const event of events) {
      switch (event.type) {
        case "fill": {
          const contract = event.contract ?? 0;
          this.out.push({ to: "all", msg: this.tradeMsg(event) });
          this.traded.add(event.buyer).add(event.seller);
          this.ownDirty.add(`${event.buyer}:${contract}`).add(`${event.seller}:${contract}`);
          this.bookDirty.add(contract);
          break;
        }
        case "order_rested":
        case "order_cancelled":
          // These events carry no contract number; refreshing every book is cheap.
          this.match.books.forEach((_, contract) => {
            this.ownDirty.add(`${event.player}:${contract}`);
            this.bookDirty.add(contract);
          });
          break;
      }
    }
  }

  /** Queues the book and the changed accounts, so they go out before whatever comes next. */
  private sync(): void {
    for (const contract of [...this.bookDirty].sort((a, b) => a - b)) {
      if (contract < this.match.books.length) {
        this.out.push({ to: "all", msg: this.bookMsg(contract) });
      }
    }
    for (const key of this.ownDirty) {
      const [seat, contract] = key.split(":").map(Number) as [number, number];
      // A player who has left gets nothing more from this table.
      const here = this.seats[seat]!.kind === "human" && !this.match.left[seat];
      if (here && contract < this.match.books.length) {
        this.out.push({ to: seat, msg: this.ownMsg(seat, contract) });
      }
    }
    this.bookDirty.clear();
    this.ownDirty.clear();
  }

  private flush(): Outgoing[] {
    this.sync();
    const out = this.out;
    this.out = [];
    return out;
  }

  /** A contract number goes on the wire only for questions that have several. */
  private tag(contract: number): { contract?: number } {
    return this.match.books.length > 1 ? { contract } : {};
  }

  private bookMsg(contract: number): TableMsg {
    return { type: "book", ...bookView(this.match, undefined, contract), ...this.tag(contract) };
  }

  private ownMsg(seat: number, contract: number): TableMsg {
    return { type: "own", ...playerView(this.match, seat, contract), ...this.tag(contract) };
  }

  private tradeMsg(fill: Fill): TableMsg {
    return {
      type: "trade",
      buyer: fill.buyer,
      seller: fill.seller,
      price: fill.price,
      qty: fill.qty,
      taker: fill.taker,
      ...this.tag(fill.contract ?? 0),
    };
  }

  /** What each contract of a question settles at: its answer, or 100 and 0 per option. */
  private answers(question: TableQuestion): number[] {
    return question.options
      ? question.options.map((_, option) => (option === question.answer ? 100 : 0))
      : [question.answer];
  }

  private openNext(now: number): void {
    const question = this.questions[this.match.question + 1]!;
    const answers = this.answers(question);
    this.apply({
      kind: "open",
      t: now,
      scale: question.scale,
      ...(answers.length > 1 ? { contracts: answers.length } : {}),
    });
    this.ready.clear();
    this.nextQuestionAt = null;
    this.nextBotAt = now + this.botTickMs;
    const difficulty = question.difficulty ?? 1;
    // Each option is its own yes/no market, so a bot seat runs one bot per option, each with
    // its own noisy read of whether that option is the right one.
    answers.forEach((answer, contract) => {
      const signals = drawSignals(
        question.scale,
        answer,
        this.noises.map((noise) => noise * difficulty),
        this.rng,
      );
      this.makeBot.forEach((make, seat) => {
        if (!make) return;
        const bots = this.bots[seat]!;
        bots[contract] ??= make(contract);
        bots[contract].onRound({
          seat,
          players: this.seats.length,
          seconds: this.match.config.secondsPerQuestion,
          scale: question.scale,
          signal: signals[seat]!,
          noise: this.noises[seat]! * difficulty * (question.scale === "log" ? 1 : LINEAR_NOISE),
        });
      });
    });
    this.out.push({ to: "all", msg: this.questionMsg(now) });
    answers.forEach((_, contract) => {
      this.bookDirty.add(contract);
      this.seats.forEach((_seat, seat) => {
        this.ownDirty.add(`${seat}:${contract}`);
      });
    });
  }

  private runBots(now: number): void {
    const turns = this.match.books.flatMap((_, contract) =>
      this.bots.flatMap((bots, seat) => (bots.length > 0 ? [{ seat, contract }] : [])),
    );
    for (let i = turns.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      [turns[i], turns[j]] = [turns[j]!, turns[i]!];
    }
    for (const { seat, contract } of turns) {
      const view = {
        timeLeft: (this.match.closesAt - now) / 1000,
        ...bookView(this.match, undefined, contract),
        trades: this.match.tapes[contract]!,
        ...playerView(this.match, seat, contract),
      };
      for (const command of this.bots[seat]![contract]!.onTick(view)) {
        // A bot only knows its own contract: its orders and its cancel-all stay inside it.
        if (command.kind === "cancelAll" && this.match.books.length > 1) {
          for (const order of view.orders) {
            this.submit(seat, { kind: "cancel", orderId: order.id }, now);
          }
        } else if (command.kind === "place" && contract > 0) {
          this.submit(seat, { ...command, contract }, now);
        } else {
          this.submit(seat, command, now);
        }
      }
    }
  }

  private settle(now: number): void {
    const question = this.questions[this.match.question]!;
    const answers = this.answers(question);
    this.apply({ kind: "settle", t: now, answer: answers.length > 1 ? answers : answers[0]! });
    if (this.match.phase === "settled") this.nextQuestionAt = now + this.revealMs;
    this.out.push({ to: "all", msg: this.settledMsg(now) });
    if (this.match.phase === "over") this.out.push({ to: "all", msg: this.endMsg() });
  }

  private questionMsg(now: number): TableMsg {
    const question = this.questions[this.match.question]!;
    return {
      type: "question",
      index: this.match.question,
      total: this.questions.length,
      text: question.text,
      unit: question.unit,
      scale: question.scale,
      ...(question.options ? { options: question.options } : {}),
      closesAt: this.match.closesAt,
      now,
    };
  }

  private settledMsg(now: number): TableMsg {
    const index = this.match.results.length - 1;
    const question = this.questions[index]!;
    return {
      type: "settled",
      index,
      answer: question.answer,
      note: question.note ?? null,
      results: this.match.results[index]!,
      totals: [...this.match.totals],
      nextAt: this.nextQuestionAt,
      now,
    };
  }

  private endMsg(): TableMsg {
    return { type: "match_end", totals: [...this.match.totals], standings: standings(this.match) };
  }
}
