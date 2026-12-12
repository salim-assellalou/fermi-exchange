// Position, average cost and realized P&L for one player on one question.
//
// Amounts are in the question's own units: a lot bought at p and settled at V makes V - p. A
// scale turns a price into what one lot is worth there (the price itself on both scales), so
// P&L is always a difference of two such values and the average cost of a position is the
// mean of its entry prices.
import type { Scale } from "./scales.ts";

export interface Account {
  /** Signed lots: positive is long, negative is short. */
  position: number;
  /** Sum of the entry values of the open lots. */
  cost: number;
  /** Points banked by closing trades. Final once made. */
  realized: number;
}

export function createAccount(): Account {
  return { position: 0, cost: 0, realized: 0 };
}

/** Average entry price of the open position, or null when flat. */
export function avgCost(account: Account, scale: Scale): number | null {
  if (account.position === 0) return null;
  return scale.price(account.cost / Math.abs(account.position));
}

/** Applies a trade of `qty` lots at a price worth `value`; `direction` is +1 buy, -1 sell. */
export function applyTrade(account: Account, direction: 1 | -1, value: number, qty: number): void {
  const held = Math.abs(account.position);
  if (held === 0 || Math.sign(account.position) === direction) {
    account.position += direction * qty;
    account.cost += qty * value;
    return;
  }
  // The trade is against the position: close lots at average cost, and if it is larger than
  // the position, open the rest in the new direction at the trade price.
  const closing = Math.min(held, qty);
  const average = account.cost / held;
  account.realized += -direction * closing * (value - average);
  const opening = qty - closing;
  account.position += direction * qty;
  account.cost = opening > 0 ? opening * value : average * (held - closing);
}

/**
 * Marks the open position to the answer's value. `capPerLot` limits what one lot can win or
 * lose at settlement (null for no limit); realized P&L is never capped.
 */
export function settlement(
  account: Account,
  answerValue: number,
  capPerLot: number | null,
): number {
  if (account.position === 0) return 0;
  const held = Math.abs(account.position);
  let perLot = Math.sign(account.position) * (answerValue - account.cost / held);
  if (capPerLot !== null) perLot = Math.max(-capPerLot, Math.min(capPerLot, perLot));
  return perLot * held;
}
