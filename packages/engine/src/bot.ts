// The interface a trading bot implements. The same interface serves the reference bots that
// fill seats at a table and the bots submitted to the algorithmic league.
import type { Level } from "./book.ts";
import type { OwnOrder } from "./match.ts";
import type { ScaleId } from "./scales.ts";
import type { Command, Player } from "./types.ts";

/** What a bot is told when a question opens. */
export interface RoundInfo {
  seat: Player;
  players: number;
  /** Trading time for this question, in seconds. */
  seconds: number;
  scale: ScaleId;
  /** The bot's private estimate of the answer (on a linear market, of its probability in percent). */
  signal: number;
  /**
   * How far off the estimate typically is: the standard deviation of ln(signal / answer) on
   * the log scale, of (signal - truth) / 100 on the linear scale.
   */
  noise: number;
}

export interface TapeEntry {
  buyer: Player;
  seller: Player;
  price: number;
  qty: number;
}

/** What a bot sees on each tick: the public book and tape, and its own account. */
export interface MarketView {
  /** Seconds until trading closes. */
  timeLeft: number;
  bids: Level[];
  asks: Level[];
  /** Every trade of this question so far, oldest first. */
  trades: readonly TapeEntry[];
  position: number;
  avgCost: number | null;
  realized: number;
  orders: OwnOrder[];
}

export type BotCommand = Exclude<Command, { kind: "leave" }>;

export interface Bot {
  onRound(info: RoundInfo): void;
  onTick(view: MarketView): BotCommand[];
}
