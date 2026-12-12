import type { ScaleId } from "./scales.ts";
import type { Tick } from "./ticks.ts";

export type Side = "buy" | "sell";

/** A seat at the table, 0-based. */
export type Player = number;

export interface Order {
  id: number;
  player: Player;
  side: Side;
  tick: Tick;
  /** Lots still unfilled. */
  qty: number;
}

export interface Fill {
  buyer: Player;
  seller: Player;
  tick: Tick;
  price: number;
  qty: number;
  /** The player whose incoming order caused the trade. */
  taker: Player;
  makerOrderId: number;
  takerOrderId: number;
  /** Which contract of the question traded; absent on a question with a single contract. */
  contract?: number;
}

export type Command =
  | { kind: "place"; side: Side; price: number; qty: number; contract?: number }
  | { kind: "cancel"; orderId: number }
  | { kind: "cancelAll" }
  | { kind: "leave" };

export type Refusal =
  | "not_trading"
  | "not_seated"
  | "left"
  | "bad_command"
  | "bad_contract"
  | "bad_price"
  | "bad_qty"
  | "too_many_orders"
  | "unknown_order";

export type CancelReason = "user" | "self_trade" | "closed" | "left";

/** One contract of a question with several, as it stood for one player at settlement. */
export interface Leg {
  position: number;
  avgCost: number | null;
  realized: number;
  settlement: number;
}

export interface QuestionResult {
  /** Position and average cost in the question's contract; 0 and null when it has several. */
  position: number;
  avgCost: number | null;
  realized: number;
  settlement: number;
  total: number;
  /** Per contract, on a question with several. */
  legs?: Leg[];
}

export type EventBody =
  | {
      type: "question_opened";
      question: number;
      closesAt: number;
      scale: ScaleId;
      /** Present when the question has more than one contract. */
      contracts?: number;
    }
  | {
      type: "order_accepted";
      orderId: number;
      player: Player;
      side: Side;
      tick: Tick;
      price: number;
      qty: number;
      contract?: number;
    }
  | ({ type: "fill" } & Fill)
  | { type: "order_rested"; orderId: number; player: Player; qty: number }
  | { type: "order_cancelled"; orderId: number; player: Player; qty: number; reason: CancelReason }
  | { type: "player_left"; player: Player }
  | { type: "trading_closed"; question: number }
  | {
      type: "settled";
      question: number;
      /** One value, or one per contract. */
      answer: number | number[];
      results: QuestionResult[];
    }
  | { type: "match_ended"; totals: number[]; standings: Player[] };

/** Every state change, numbered in order and stamped with the time it was applied. */
export type Event = EventBody & { seq: number; t: number };
