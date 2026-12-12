// The price grid: every price with exactly three significant figures, at every scale.
// 330, 331, ... 999, 1000, 1010, ... so a tick is 0.1% to 1% of the price whether the
// answer is 88 or 8e67. A tick is stored as an integer index (tick 0 is 1.00, 900 ticks per
// decade) so two orders at the same price always compare equal.

export type Tick = number;
export type SnapMode = "down" | "up" | "nearest";

export const TICKS_PER_DECADE = 900;
export const MIN_PRICE = 1e-9;
export const MAX_PRICE = 1e99;

export function isValidPrice(price: unknown): price is number {
  return typeof price === "number" && price >= MIN_PRICE && price <= MAX_PRICE;
}

export function priceOf(tick: Tick): number {
  const exponent = Math.floor(tick / TICKS_PER_DECADE);
  const mantissa = tick - exponent * TICKS_PER_DECADE + 100;
  // Parsing the decimal text gives the correctly rounded double; multiplying by a power of
  // ten would not (330 * 1e-2 is not 3.3).
  return Number(`${mantissa}e${exponent - 2}`);
}

function nearestTick(price: number): Tick {
  const [mantissa, exponent] = price.toExponential(2).split("e");
  return Number(exponent) * TICKS_PER_DECADE + Math.round(Number(mantissa) * 100) - 100;
}

export function snap(price: number, mode: SnapMode): Tick {
  const tick = nearestTick(price);
  if (mode === "down" && priceOf(tick) > price) return tick - 1;
  if (mode === "up" && priceOf(tick) < price) return tick + 1;
  return tick;
}
