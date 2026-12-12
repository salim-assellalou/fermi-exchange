// The live quote: a bid and an ask that follow the mid and the spread without a Post button.
//
// This file decides; it sends nothing. `observe` reads what the server says about the player's
// orders and fills, `reconcile` says which orders to cancel and place so the book matches the
// quote the player wants. Three rules shape it:
//   - a quote that would trade at once is held back, not sent: dragging the mid through the
//     book never takes liquidity by accident;
//   - an order the player cancels by hand is let go: that side stays off until re-armed;
//   - requotes are spaced out, so a slider cannot flood the server or the book.
import { type OwnOrder, SCALES, type ScaleId, type Side } from "../../engine/src/index.ts";
import { SPREAD_RANGE } from "./quote.ts";

/** Least time between two batches of orders from the live quote. */
export const QUOTE_THROTTLE_MS = 250;
/** How long a side waits after a fill before it quotes again, when it keeps quoting. */
export const FILL_DELAY_MS = 1000;
/** A placed order the server has not shown after this long is taken as refused. */
export const PENDING_MS = 3000;

/** What a side does once it has traded: quote again, or stay off until re-armed. */
export type AfterFill = "keep" | "pause";
export type Why = "filled" | "hand" | "refused";

export type SideState =
  | { phase: "idle"; notBefore: number }
  // Sent, not yet seen in the player's orders. `known` holds the ids that were there before.
  | {
      phase: "pending";
      price: number;
      size: number;
      known: number[];
      fillsSeen: number;
      sentAt: number;
    }
  | { phase: "working"; id: number; price: number; size: number; left: number; fillsSeen: number }
  | { phase: "off"; why: Why };

export interface Live {
  buy: SideState;
  sell: SideState;
  nextSendAt: number;
}

/** One of the player's own trades on the question, oldest first. */
export interface MyFill {
  side: Side;
  price: number;
  qty: number;
  /** True when the player's resting order was hit; false when the player took. */
  passive: boolean;
}

export type Action =
  | { kind: "cancel"; id: number }
  | { kind: "place"; side: Side; price: number; qty: number };

export interface Quote {
  bid: number;
  ask: number;
}

/** A price level of the book, as far as the live quote needs it. */
export interface Depth {
  price: number;
  qty: number;
}

export const SIDES: readonly Side[] = ["buy", "sell"];

export const freshLive = (): Live => ({
  buy: { phase: "idle", notBefore: 0 },
  sell: { phase: "idle", notBefore: 0 },
  nextSendAt: 0,
});

/** Ids of the orders the live quote has resting. */
export function managedIds(live: Live): number[] {
  return SIDES.flatMap((side) => {
    const state = live[side];
    return state.phase === "working" ? [state.id] : [];
  });
}

/**
 * The best bid and ask the live quote could trade with: the book without the lots of its own
 * resting orders. The player's hand-placed orders count as someone else's, so the live quote
 * never trades with them either.
 */
export function bestOfOthers(
  bids: Depth[],
  asks: Depth[],
  live: Live,
): { bid: number | undefined; ask: number | undefined } {
  const best = (levels: Depth[], state: SideState) =>
    levels.find(
      (level) =>
        level.qty > (state.phase === "working" && state.price === level.price ? state.left : 0),
    )?.price;
  return { bid: best(bids, live.buy), ask: best(asks, live.sell) };
}

/** The price a side should rest at, or null when it has none or would trade at once. */
export function target(
  side: Side,
  want: Quote | null,
  others: { bid: number | undefined; ask: number | undefined },
): number | null {
  if (!want) return null;
  if (side === "buy") return others.ask !== undefined && want.bid >= others.ask ? null : want.bid;
  return others.bid !== undefined && want.ask <= others.bid ? null : want.ask;
}

/** Brings the state up to date with the player's orders and fills as the server reports them. */
export function observe(
  live: Live,
  orders: OwnOrder[],
  fills: MyFill[],
  now: number,
  afterFill: AfterFill,
): { live: Live; actions: Action[] } {
  const actions: Action[] = [];
  const filled = (): SideState =>
    afterFill === "pause"
      ? { phase: "off", why: "filled" }
      : { phase: "idle", notBefore: now + FILL_DELAY_MS };

  const next = (side: Side, state: SideState): SideState => {
    if (state.phase === "pending") {
      const order = orders.find(
        (o) => o.side === side && o.price === state.price && !state.known.includes(o.id),
      );
      // Any trade on this side since the order went out: the order it replaced was hit before
      // its cancel arrived, or this one traded on arrival.
      const traded = fills.slice(state.fillsSeen).some((f) => f.side === side);
      if (order) {
        if (traded && afterFill === "pause") {
          actions.push({ kind: "cancel", id: order.id });
          return { phase: "off", why: "filled" };
        }
        return {
          phase: "working",
          id: order.id,
          price: state.price,
          size: state.size,
          left: order.qty,
          fillsSeen: state.fillsSeen,
        };
      }
      if (traded) return filled();
      return now - state.sentAt > PENDING_MS ? { phase: "off", why: "refused" } : state;
    }
    if (state.phase === "working") {
      const order = orders.find((o) => o.id === state.id);
      if (order) {
        if (order.qty >= state.left) return state;
        if (afterFill === "pause") {
          actions.push({ kind: "cancel", id: order.id });
          return { phase: "off", why: "filled" };
        }
        // Keep quoting: the rest of the order keeps its place in the queue.
        return { ...state, left: order.qty };
      }
      // Gone. A resting fill at its price says it traded; otherwise the player cancelled it.
      const hit = fills
        .slice(state.fillsSeen)
        .some((f) => f.side === side && f.passive && f.price === state.price);
      return hit ? filled() : { phase: "off", why: "hand" };
    }
    return state;
  };

  const buy = next("buy", live.buy);
  const sell = next("sell", live.sell);
  if (buy === live.buy && sell === live.sell) return { live, actions };
  return { live: { ...live, buy, sell }, actions };
}

/** The orders to cancel and place so the book holds the quote the player wants. */
export function reconcile(
  live: Live,
  want: Quote | null,
  qty: number,
  orders: OwnOrder[],
  fills: MyFill[],
  others: { bid: number | undefined; ask: number | undefined },
  now: number,
): { live: Live; actions: Action[] } {
  if (now < live.nextSendAt) return { live, actions: [] };
  const cancels: Action[] = [];
  const places: Action[] = [];
  const known = orders.map((o) => o.id);

  const next = (side: Side, state: SideState): SideState => {
    if (state.phase === "off" || state.phase === "pending") return state;
    const price = target(side, want, others);
    if (state.phase === "working") {
      if (price === state.price && qty === state.size) return state;
      cancels.push({ kind: "cancel", id: state.id });
    } else if (price === null || now < state.notBefore) {
      return state;
    }
    if (price === null) return { phase: "idle", notBefore: 0 };
    places.push({ kind: "place", side, price, qty });
    return { phase: "pending", price, size: qty, known, fillsSeen: fills.length, sentAt: now };
  };

  const buy = next("buy", live.buy);
  const sell = next("sell", live.sell);
  // Every cancel goes before any place, so a new bid never meets the old ask it replaces.
  const actions = [...cancels, ...places];
  if (actions.length === 0) return { live, actions };
  return { live: { buy, sell, nextSendAt: now + QUOTE_THROTTLE_MS }, actions };
}

/** Puts back the sides that were switched off; working sides are left alone. */
export function rearm(live: Live): Live {
  const on = (state: SideState): SideState =>
    state.phase === "off" ? { phase: "idle", notBefore: 0 } : state;
  return { ...live, buy: on(live.buy), sell: on(live.sell) };
}

/** The mid moved by a number of price steps, kept on the scale. */
export function nudgeMid(scale: ScaleId, mid: number, steps: number): number {
  const s = SCALES[scale];
  if (!s.isValidPrice(mid)) return mid;
  const moved = s.priceOf(s.snap(mid, "nearest") + steps);
  if (scale === "linear") return Math.max(1, Math.min(99, moved));
  return s.isValidPrice(moved) ? moved : mid;
}

/** The spread widened or tightened by a number of steps, kept in its range. */
export function nudgeSpread(scale: ScaleId, spread: number, steps: number): number {
  const range = SPREAD_RANGE[scale];
  return Math.max(range.min, Math.min(range.max, spread + steps));
}
