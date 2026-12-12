// A scale says how a market's prices are spaced and what a price is worth in points.
//
// "log" is the number scale: prices on the three-significant-figure grid, whose steps grow
// with the price, and a lot worth (answer - price). "linear" is for yes/no and multiple-choice
// markets: whole prices from 1 to 99 read as a probability in percent, a lot worth
// (answer - price) with the answer 0 or 100.
import { isValidPrice, priceOf, type SnapMode, snap, type Tick } from "./ticks.ts";

export type ScaleId = "log" | "linear";

export interface Scale {
  id: ScaleId;
  isValidPrice(price: unknown): price is number;
  isValidAnswer(answer: number): boolean;
  snap(price: number, mode: SnapMode): Tick;
  priceOf(tick: Tick): number;
  /** Points one lot is worth at this price; P&L is a difference of two of these. */
  value(price: number): number;
  /** Inverse of `value`. */
  price(value: number): number;
}

export const LOG_SCALE: Scale = {
  id: "log",
  isValidPrice,
  isValidAnswer: (answer) => answer > 0 && Number.isFinite(answer),
  snap,
  priceOf,
  value: (price) => price,
  price: (value) => value,
};

export const LINEAR_SCALE: Scale = {
  id: "linear",
  isValidPrice: (price): price is number => typeof price === "number" && price >= 1 && price <= 99,
  isValidAnswer: (answer) => answer >= 0 && answer <= 100,
  snap: (price, mode) =>
    mode === "down" ? Math.floor(price) : mode === "up" ? Math.ceil(price) : Math.round(price),
  priceOf: (tick) => tick,
  value: (price) => price,
  price: (value) => value,
};

export const SCALES: Record<ScaleId, Scale> = { log: LOG_SCALE, linear: LINEAR_SCALE };
