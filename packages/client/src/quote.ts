// A two-sided quote from a mid price and a spread, as the order ticket's sliders give it.
import { SCALES, type ScaleId } from "../../engine/src/index.ts";

/** Spread a quote may have: percent of the bid on a number market, points on a yes/no one. */
export const SPREAD_RANGE: Record<ScaleId, { min: number; max: number; start: number }> = {
  log: { min: 1, max: 300, start: 40 },
  linear: { min: 2, max: 60, start: 10 },
};

/**
 * The bid and ask around `mid`, on the price grid.
 *
 * On a number market the spread is how far the ask is above the bid, in percent, the same
 * figure the order book shows; the mid sits between them in ratio (bid × ask = mid²). On a
 * yes/no market the spread is in points and the mid is halfway. The bid rounds down to the
 * grid and the ask up, as the engine would round them, so the quote is never tighter than
 * asked. Null when the mid is not a valid price or no such quote fits on the scale.
 */
export function quoteAround(
  scale: ScaleId,
  mid: number,
  spread: number,
): { bid: number; ask: number } | null {
  const s = SCALES[scale];
  if (!Number.isFinite(mid) || !Number.isFinite(spread) || spread <= 0 || mid <= 0) return null;
  let low: number;
  let high: number;
  if (scale === "log") {
    const half = Math.sqrt(1 + spread / 100);
    low = mid / half;
    high = mid * half;
  } else {
    // Prices run from 1 to 99: a quote that would leave the scale is held at its edge.
    low = Math.max(1, mid - spread / 2);
    high = Math.min(99, mid + spread / 2);
  }
  if (!s.isValidPrice(low) || !s.isValidPrice(high)) return null;
  const bid = s.priceOf(s.snap(low, "down"));
  const ask = s.priceOf(s.snap(high, "up"));
  return s.isValidPrice(bid) && s.isValidPrice(ask) && bid < ask ? { bid, ask } : null;
}
