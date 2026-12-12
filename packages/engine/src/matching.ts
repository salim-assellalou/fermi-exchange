// Crosses an incoming limit order against the book: best price first, then the oldest order
// at that price. Trades happen at the resting order's price.
import { type Book, bestTick, remove } from "./book.ts";
import type { Scale } from "./scales.ts";
import type { Fill, Order } from "./types.ts";

export interface CrossResult {
  fills: Fill[];
  /** The taker's own resting orders that were in the way, cancelled so the book never crosses. */
  selfCancelled: Order[];
}

/** Fills `incoming` as far as its limit allows and reduces `incoming.qty` to what is left. */
export function cross(book: Book, incoming: Order, scale: Scale): CrossResult {
  const fills: Fill[] = [];
  const selfCancelled: Order[] = [];
  const opposite = incoming.side === "buy" ? "sell" : "buy";
  while (incoming.qty > 0) {
    const best = bestTick(book, opposite);
    if (best === null) break;
    if (incoming.side === "buy" ? best > incoming.tick : best < incoming.tick) break;
    const maker = book[opposite].get(best)![0]!;
    if (maker.player === incoming.player) {
      // A player never trades with themself. Cancelling the resting order (rather than
      // skipping it) keeps the best bid below the best ask at all times.
      remove(book, maker.id);
      selfCancelled.push(maker);
      continue;
    }
    const qty = Math.min(incoming.qty, maker.qty);
    maker.qty -= qty;
    incoming.qty -= qty;
    fills.push({
      buyer: incoming.side === "buy" ? incoming.player : maker.player,
      seller: incoming.side === "buy" ? maker.player : incoming.player,
      tick: best,
      price: scale.priceOf(best),
      qty,
      taker: incoming.player,
      makerOrderId: maker.id,
      takerOrderId: incoming.id,
    });
    if (maker.qty === 0) remove(book, maker.id);
  }
  return { fills, selfCancelled };
}
