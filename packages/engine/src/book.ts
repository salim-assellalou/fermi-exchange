// The resting orders of one question: a first-in-first-out queue per price level.
import type { Scale } from "./scales.ts";
import type { Tick } from "./ticks.ts";
import type { Order, Player, Side } from "./types.ts";

export interface Book {
  buy: Map<Tick, Order[]>;
  sell: Map<Tick, Order[]>;
  byId: Map<number, Order>;
}

export interface Level {
  tick: Tick;
  price: number;
  qty: number;
  orders: number;
}

export function createBook(): Book {
  return { buy: new Map(), sell: new Map(), byId: new Map() };
}

/** Highest bid or lowest ask, or null when that side is empty. */
export function bestTick(book: Book, side: Side): Tick | null {
  let best: Tick | null = null;
  for (const tick of book[side].keys()) {
    if (best === null || (side === "buy" ? tick > best : tick < best)) best = tick;
  }
  return best;
}

export function rest(book: Book, order: Order): void {
  const queue = book[order.side].get(order.tick);
  if (queue) queue.push(order);
  else book[order.side].set(order.tick, [order]);
  book.byId.set(order.id, order);
}

export function remove(book: Book, orderId: number): Order | null {
  const order = book.byId.get(orderId);
  if (!order) return null;
  book.byId.delete(orderId);
  const queue = book[order.side].get(order.tick)!;
  queue.splice(queue.indexOf(order), 1);
  if (queue.length === 0) book[order.side].delete(order.tick);
  return order;
}

/** Price levels of one side, best first. */
export function levels(
  book: Book,
  side: Side,
  scale: Scale,
  depth = Number.POSITIVE_INFINITY,
): Level[] {
  const ticks = [...book[side].keys()].sort((a, b) => (side === "buy" ? b - a : a - b));
  return ticks.slice(0, depth).map((tick) => {
    const queue = book[side].get(tick)!;
    return {
      tick,
      price: scale.priceOf(tick),
      qty: queue.reduce((sum, order) => sum + order.qty, 0),
      orders: queue.length,
    };
  });
}

/** A player's resting orders, oldest first. */
export function ordersOf(book: Book, player: Player): Order[] {
  return [...book.byId.values()].filter((order) => order.player === player);
}

/** Lots queued ahead of this order at its own price. */
export function queueAhead(book: Book, order: Order): number {
  let ahead = 0;
  for (const other of book[order.side].get(order.tick) ?? []) {
    if (other === order) break;
    ahead += other.qty;
  }
  return ahead;
}
