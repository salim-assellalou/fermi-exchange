// A match: several questions, each traded on its own order book for a fixed time and then
// settled at its answer. A question usually is one contract; a multiple-choice question is one
// contract per option, each with its own book, all trading on the same clock. The engine reads no clock and holds no answers: the caller passes
// the time with every call and the answer only when a question settles.
import { type Account, applyTrade, avgCost, createAccount, settlement } from "./accounts.ts";
import {
  type Book,
  createBook,
  type Level,
  levels,
  ordersOf,
  queueAhead,
  remove,
  rest,
} from "./book.ts";
import { cross } from "./matching.ts";
import { LOG_SCALE, SCALES, type Scale, type ScaleId } from "./scales.ts";
import type {
  CancelReason,
  Command,
  Event,
  EventBody,
  Fill,
  Leg,
  Order,
  Player,
  QuestionResult,
  Refusal,
  Side,
} from "./types.ts";

export interface MatchConfig {
  players: number;
  questions: number;
  secondsPerQuestion: number;
  /** Most points one lot can win or lose at settlement; null for no limit. */
  settleCapPerLot: number | null;
  /** Technical bounds that keep one player from flooding the book. */
  maxOpenOrders: number;
  maxQty: number;
}

/** Most contracts one question may have. */
export const MAX_CONTRACTS = 8;

export const DEFAULT_CONFIG: Omit<MatchConfig, "players"> = {
  questions: 5,
  secondsPerQuestion: 60,
  settleCapPerLot: null,
  maxOpenOrders: 200,
  maxQty: 1_000_000,
};

export type Phase = "lobby" | "trading" | "closed" | "settled" | "over";

export interface Match {
  config: MatchConfig;
  phase: Phase;
  /** Index of the current question; -1 before the first opens. */
  question: number;
  closesAt: number;
  /** Price grid and scoring of the current question. */
  scale: Scale;
  /** One book, one set of accounts and one tape per contract of the current question. */
  books: Book[];
  ledgers: Account[][];
  tapes: Fill[][];
  /** The first contract's book, accounts and tape: the whole question when it has one. */
  book: Book;
  accounts: Account[];
  /** Trades of the current question, oldest first. */
  tape: Fill[];
  left: boolean[];
  /** Each player's average place over the settled questions; lower is better. */
  totals: number[];
  /** Each player's place on each settled question, 1 for the best. */
  places: number[][];
  results: QuestionResult[][];
  nextOrderId: number;
  seq: number;
}

export type SubmitResult = { ok: true; events: Event[] } | { ok: false; reason: Refusal };

export function createMatch(config: MatchConfig): Match {
  const book = createBook();
  const accounts = Array.from({ length: config.players }, createAccount);
  const tape: Fill[] = [];
  return {
    config,
    phase: "lobby",
    question: -1,
    closesAt: 0,
    scale: LOG_SCALE,
    books: [book],
    ledgers: [accounts],
    tapes: [tape],
    book,
    accounts,
    tape,
    left: Array.from({ length: config.players }, () => false),
    totals: Array.from({ length: config.players }, () => 0),
    places: [],
    results: [],
    nextOrderId: 1,
    seq: 0,
  };
}

function stamp(match: Match, now: number, bodies: EventBody[]): Event[] {
  return bodies.map((body) => ({ ...body, seq: ++match.seq, t: now }));
}

/** Opens the first question, or the next one after a settlement. */
export function openQuestion(
  match: Match,
  now: number,
  scale: ScaleId = "log",
  contracts = 1,
): Event[] {
  if (match.phase !== "lobby" && match.phase !== "settled") {
    throw new Error(`cannot open a question while ${match.phase}`);
  }
  if (!Number.isInteger(contracts) || contracts < 1 || contracts > MAX_CONTRACTS) {
    throw new Error(`a question has 1 to ${MAX_CONTRACTS} contracts`);
  }
  match.question += 1;
  match.phase = "trading";
  match.closesAt = now + match.config.secondsPerQuestion * 1000;
  match.scale = SCALES[scale];
  match.books = Array.from({ length: contracts }, createBook);
  match.ledgers = match.books.map(() =>
    Array.from({ length: match.config.players }, createAccount),
  );
  match.tapes = match.books.map(() => []);
  match.book = match.books[0]!;
  match.accounts = match.ledgers[0]!;
  match.tape = match.tapes[0]!;
  return stamp(match, now, [
    {
      type: "question_opened",
      question: match.question,
      closesAt: match.closesAt,
      scale,
      ...(contracts > 1 ? { contracts } : {}),
    },
  ]);
}

/** Every resting order of a player across the question's contracts, oldest first. */
function allOrdersOf(match: Match, player: Player): Order[] {
  return match.books.flatMap((book) => ordersOf(book, player)).sort((a, b) => a.id - b.id);
}

function bookOf(match: Match, orderId: number): Book | undefined {
  return match.books.find((book) => book.byId.has(orderId));
}

function cancelOrders(match: Match, orders: Order[], reason: CancelReason): EventBody[] {
  return orders.map((order) => {
    const book = bookOf(match, order.id);
    if (book) remove(book, order.id);
    return {
      type: "order_cancelled",
      orderId: order.id,
      player: order.player,
      qty: order.qty,
      reason,
    };
  });
}

function place(
  match: Match,
  player: Player,
  side: Side,
  price: number,
  qty: number,
  contract: number,
): EventBody[] {
  // A bid rounds down and an ask rounds up, so the grid never makes an order more
  // aggressive than the price the player gave.
  const { scale } = match;
  const book = match.books[contract]!;
  const accounts = match.ledgers[contract]!;
  // A question with one contract keeps its events free of the contract number.
  const tag = match.books.length > 1 ? { contract } : {};
  const tick = scale.snap(price, side === "buy" ? "down" : "up");
  const order: Order = { id: match.nextOrderId++, player, side, tick, qty };
  const out: EventBody[] = [
    {
      type: "order_accepted",
      orderId: order.id,
      player,
      side,
      tick,
      price: scale.priceOf(tick),
      qty,
      ...tag,
    },
  ];
  const { fills, selfCancelled } = cross(book, order, scale);
  for (const cancelled of selfCancelled) {
    out.push({
      type: "order_cancelled",
      orderId: cancelled.id,
      player,
      qty: cancelled.qty,
      reason: "self_trade",
    });
  }
  for (const raw of fills) {
    const fill: Fill = { ...raw, ...tag };
    applyTrade(accounts[fill.buyer]!, 1, scale.value(fill.price), fill.qty);
    applyTrade(accounts[fill.seller]!, -1, scale.value(fill.price), fill.qty);
    match.tapes[contract]!.push(fill);
    out.push({ type: "fill", ...fill });
  }
  if (order.qty > 0) {
    rest(book, order);
    out.push({ type: "order_rested", orderId: order.id, player, qty: order.qty });
  }
  return out;
}

/** Applies one player command. A refused command changes nothing. */
export function submit(match: Match, player: Player, command: Command, now: number): SubmitResult {
  if (!Number.isInteger(player) || player < 0 || player >= match.config.players) {
    return { ok: false, reason: "not_seated" };
  }
  if (match.left[player]) return { ok: false, reason: "left" };
  if (command.kind === "leave") {
    match.left[player] = true;
    const cancelled = cancelOrders(match, allOrdersOf(match, player), "left");
    return { ok: true, events: stamp(match, now, [...cancelled, { type: "player_left", player }]) };
  }
  if (match.phase !== "trading" || now >= match.closesAt)
    return { ok: false, reason: "not_trading" };
  switch (command.kind) {
    case "place": {
      if (command.side !== "buy" && command.side !== "sell")
        return { ok: false, reason: "bad_command" };
      const contract = command.contract ?? 0;
      if (!Number.isInteger(contract) || contract < 0 || contract >= match.books.length) {
        return { ok: false, reason: "bad_contract" };
      }
      if (!match.scale.isValidPrice(command.price)) return { ok: false, reason: "bad_price" };
      if (!Number.isInteger(command.qty) || command.qty < 1 || command.qty > match.config.maxQty) {
        return { ok: false, reason: "bad_qty" };
      }
      if (allOrdersOf(match, player).length >= match.config.maxOpenOrders) {
        return { ok: false, reason: "too_many_orders" };
      }
      const events = place(match, player, command.side, command.price, command.qty, contract);
      return { ok: true, events: stamp(match, now, events) };
    }
    case "cancel": {
      const order = bookOf(match, command.orderId)?.byId.get(command.orderId);
      // Someone else's order answers the same as a missing one, so ids leak nothing.
      if (!order || order.player !== player) return { ok: false, reason: "unknown_order" };
      return { ok: true, events: stamp(match, now, cancelOrders(match, [order], "user")) };
    }
    case "cancelAll":
      return {
        ok: true,
        events: stamp(match, now, cancelOrders(match, allOrdersOf(match, player), "user")),
      };
    default:
      return { ok: false, reason: "bad_command" };
  }
}

/** Closes trading once the clock has run out. Returns no events when nothing changed. */
export function step(match: Match, now: number): Event[] {
  if (match.phase !== "trading" || now < match.closesAt) return [];
  match.phase = "closed";
  const resting = match.books.flatMap((book) => [...book.byId.values()]);
  const cancelled = cancelOrders(match, resting, "closed");
  return stamp(match, now, [...cancelled, { type: "trading_closed", question: match.question }]);
}

/**
 * Marks every open position to the answer and ends the match after the last question. A
 * question with several contracts takes one answer per contract.
 */
export function settle(match: Match, answer: number | number[], now: number): Event[] {
  if (match.phase !== "closed") throw new Error(`cannot settle while ${match.phase}`);
  const answers = Array.isArray(answer) ? answer : [answer];
  if (answers.length !== match.books.length) {
    throw new Error("a question needs one answer per contract");
  }
  if (!answers.every((value) => match.scale.isValidAnswer(value))) {
    throw new Error("the answer is outside this scale");
  }
  const results = Array.from({ length: match.config.players }, (_, player): QuestionResult => {
    const legs = match.ledgers.map((accounts, contract): Leg => {
      const account = accounts[player]!;
      return {
        position: account.position,
        avgCost: avgCost(account, match.scale),
        realized: account.realized,
        settlement: settlement(
          account,
          match.scale.value(answers[contract]!),
          match.config.settleCapPerLot,
        ),
      };
    });
    if (legs.length === 1) {
      const [leg] = legs as [Leg];
      return { ...leg, total: leg.realized + leg.settlement };
    }
    const realized = legs.reduce((sum, leg) => sum + leg.realized, 0);
    const settled = legs.reduce((sum, leg) => sum + leg.settlement, 0);
    return {
      position: 0,
      avgCost: null,
      realized,
      settlement: settled,
      total: realized + settled,
      legs,
    };
  });
  match.results.push(results);
  match.places.push(places(results.map((r) => r.total)));
  match.totals = match.totals.map(
    (_, player) => match.places.reduce((sum, row) => sum + row[player]!, 0) / match.places.length,
  );
  const out: EventBody[] = [{ type: "settled", question: match.question, answer, results }];
  if (match.question + 1 >= match.config.questions) {
    match.phase = "over";
    out.push({ type: "match_ended", totals: [...match.totals], standings: standings(match) });
  } else {
    match.phase = "settled";
  }
  return stamp(match, now, out);
}

const same = (x: number, y: number) =>
  Math.abs(x - y) <= 1e-9 * Math.max(1, Math.abs(x), Math.abs(y));

/** Places on one question from each player's points: 1 for the most, ties share the mean place. */
export function places(points: number[]): number[] {
  return points.map((x) => {
    const above = points.filter((y) => y > x && !same(x, y)).length;
    const level = points.filter((y) => same(x, y)).length;
    return above + (level + 1) / 2;
  });
}

/** Questions a player won outright, the tie-break on equal average places. */
export function wins(match: Match, player: Player): number {
  return match.places.filter((row) => row[player] === 1).length;
}

/**
 * -1 when `a` finished ahead of `b`, 1 when behind, 0 when level: lower average place first,
 * then more questions won; anyone who left after everyone who stayed.
 */
function compare(match: Match, a: Player, b: Player): number {
  if (match.left[a] !== match.left[b]) return match.left[a] ? 1 : -1;
  const ta = match.totals[a]!;
  const tb = match.totals[b]!;
  if (!same(ta, tb)) return ta < tb ? -1 : 1;
  return Math.sign(wins(match, b) - wins(match, a));
}

/** Players from first to last. */
export function standings(match: Match): Player[] {
  return match.totals.map((_, player) => player).sort((a, b) => compare(match, a, b) || a - b);
}

/** Result of `a` against `b` for ratings: 1 win, 0.5 draw, 0 loss. */
export function pairScore(match: Match, a: Player, b: Player): number {
  return (1 - compare(match, a, b)) / 2;
}

export interface OwnOrder {
  id: number;
  side: Side;
  price: number;
  qty: number;
  /** Lots queued ahead of it at its price. */
  ahead: number;
}

/** What one player may see about themself during trading. Nothing is marked to market. */
export interface PlayerView {
  position: number;
  avgCost: number | null;
  realized: number;
  orders: OwnOrder[];
}

export function playerView(match: Match, player: Player, contract = 0): PlayerView {
  const account = match.ledgers[contract]![player]!;
  const book = match.books[contract]!;
  return {
    position: account.position,
    avgCost: avgCost(account, match.scale),
    realized: account.realized,
    orders: ordersOf(book, player).map((order) => ({
      id: order.id,
      side: order.side,
      price: match.scale.priceOf(order.tick),
      qty: order.qty,
      ahead: queueAhead(book, order),
    })),
  };
}

export function bookView(
  match: Match,
  depth?: number,
  contract = 0,
): { bids: Level[]; asks: Level[] } {
  const book = match.books[contract]!;
  return {
    bids: levels(book, "buy", match.scale, depth),
    asks: levels(book, "sell", match.scale, depth),
  };
}
